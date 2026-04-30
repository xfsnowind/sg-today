"use client";

import { useEffect, useRef, useState } from "react";

export interface VisitRange {
  from: string | null; // YYYY-MM-DD
  to: string | null;
}

export function VisitDatePicker({
  value,
  onChange,
}: {
  value: VisitRange;
  onChange: (r: VisitRange) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<VisitRange>(value);
  const rootRef = useRef<HTMLDivElement>(null);

  // Reset the draft from the committed value every time the popover opens, so
  // partial input edits from a previous session are dropped.
  useEffect(() => {
    if (open) setDraft(value);
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    function onDocPointerDown(e: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onDocPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const isActive = !!value.from || !!value.to;
  const label =
    value.from && value.to
      ? `${value.from} → ${value.to}`
      : value.from
        ? `From ${value.from}`
        : value.to
          ? `Until ${value.to}`
          : "Visiting on…";

  const isDirty = draft.from !== value.from || draft.to !== value.to;

  const commit = () => {
    if (isDirty) onChange(draft);
    setOpen(false);
  };
  const clear = () => {
    setDraft({ from: null, to: null });
    onChange({ from: null, to: null });
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Filter by visit dates"
        className={`px-3 py-1.5 rounded-full text-sm font-semibold border transition-colors ${
          isActive
            ? "bg-[var(--color-orange)] text-white border-[var(--color-orange)]"
            : "bg-white text-[var(--color-text-secondary)] border-[var(--color-border)] hover:border-[var(--color-orange)]"
        }`}
      >
        📅 {label}
      </button>
      {open && (
        <div className="absolute z-20 mt-2 left-0 p-4 rounded-xl bg-white border border-[var(--color-border)] shadow-lg flex flex-col gap-2 min-w-[260px]">
          <label className="text-xs text-[var(--color-text-muted)]">
            From
            <input
              type="date"
              value={draft.from ?? ""}
              onChange={(e) => setDraft((d) => ({ from: e.target.value || null, to: d.to }))}
              className="block mt-1 w-full px-2 py-1 border border-[var(--color-border)] rounded"
            />
          </label>
          <label className="text-xs text-[var(--color-text-muted)]">
            To
            <input
              type="date"
              value={draft.to ?? ""}
              onChange={(e) => setDraft((d) => ({ from: d.from, to: e.target.value || null }))}
              className="block mt-1 w-full px-2 py-1 border border-[var(--color-border)] rounded"
            />
          </label>
          <div className="flex gap-2 mt-2">
            <button
              type="button"
              className="text-xs underline text-[var(--color-text-muted)] disabled:opacity-40"
              onClick={clear}
              disabled={!isActive && !draft.from && !draft.to}
            >
              Clear
            </button>
            <button
              type="button"
              className="ml-auto text-xs font-semibold px-3 py-1 rounded-full bg-[var(--color-orange)] text-white disabled:opacity-50 disabled:cursor-not-allowed hover:opacity-90 transition-opacity"
              onClick={commit}
              disabled={!isDirty}
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
