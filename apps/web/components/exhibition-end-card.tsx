"use client";

import Link from "next/link";
import { trackEvent } from "@sg-today/analytics";

export function ExhibitionEndCard({
  remaining,
  href = "/exhibitions",
}: {
  remaining: number;
  href?: string;
}) {
  return (
    <Link
      href={href}
      onClick={() => trackEvent("exhibition_see_all_click", { placement: "rail_end", remaining })}
      className="group w-[260px] sm:w-[280px] shrink-0 rounded-2xl border-2 border-dashed border-[var(--color-border)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-warm)] hover:border-[var(--color-orange)] transition-colors flex flex-col items-center justify-center gap-2 aspect-[4/3] sm:aspect-auto sm:min-h-[280px]"
    >
      <span className="text-3xl font-[family-name:var(--font-display)] font-extrabold text-[var(--color-orange)]">
        +{remaining}
      </span>
      <span className="text-sm font-semibold text-[var(--color-text-secondary)] group-hover:text-[var(--color-orange)] transition-colors">
        See all exhibitions →
      </span>
    </Link>
  );
}
