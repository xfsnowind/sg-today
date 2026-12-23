/** Says that a read is out, over the cards of the view before it. */
export function LoadingOverlay({ label }: { label: string }) {
  return (
    <div
      className="absolute inset-0 z-10 flex items-start justify-center pt-24"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-3 px-5 py-3 rounded-full bg-white/90 shadow-lg shadow-black/5 backdrop-blur-sm border border-[var(--color-border)]">
        <svg
          className="h-4 w-4 animate-spin text-[var(--color-orange)]"
          viewBox="0 0 24 24"
          fill="none"
        >
          <circle
            className="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            strokeWidth="3"
          />
          <path
            className="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
          />
        </svg>
        <span className="text-sm font-medium text-[var(--color-text-secondary)]">{label}</span>
      </div>
    </div>
  );
}
