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
  const rootRef = useRef<HTMLDivElement>(null);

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
              value={value.from ?? ""}
              onChange={(e) => onChange({ from: e.target.value || null, to: value.to })}
              className="block mt-1 w-full px-2 py-1 border border-[var(--color-border)] rounded"
            />
          </label>
          <label className="text-xs text-[var(--color-text-muted)]">
            To
            <input
              type="date"
              value={value.to ?? ""}
              onChange={(e) => onChange({ from: value.from, to: e.target.value || null })}
              className="block mt-1 w-full px-2 py-1 border border-[var(--color-border)] rounded"
            />
          </label>
          <div className="flex gap-2 mt-2">
            <button
              type="button"
              className="text-xs underline text-[var(--color-text-muted)]"
              onClick={() => {
                onChange({ from: null, to: null });
                setOpen(false);
              }}
            >
              Clear
            </button>
            <button
              type="button"
              className="ml-auto text-xs font-semibold"
              onClick={() => setOpen(false)}
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
