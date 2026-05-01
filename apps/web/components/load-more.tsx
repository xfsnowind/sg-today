"use client";

interface LoadMoreProps {
  onClick: () => void;
  loading?: boolean;
}

export function LoadMore({ onClick, loading = false }: LoadMoreProps) {
  return (
    <div className="flex justify-center mt-8">
      <button
        onClick={onClick}
        disabled={loading}
        className="px-6 py-2.5 rounded-3xl text-sm font-medium text-[var(--color-orange)] bg-[var(--color-orange)]/5 border border-[var(--color-orange)]/20 transition-colors hover:bg-[var(--color-orange)]/10 hover:shadow-[0_0_16px_rgba(255,107,53,0.15)] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
      >
        {loading ? "Loading\u2026" : "Show more events \u2193"}
      </button>
    </div>
  );
}
