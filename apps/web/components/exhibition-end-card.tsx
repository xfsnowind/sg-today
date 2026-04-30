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
      className="group w-[200px] sm:w-[220px] shrink-0 rounded-xl border-2 border-dashed border-[var(--color-border)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-warm)] hover:border-[var(--color-orange)] transition-colors flex flex-col items-center justify-center gap-1"
    >
      <span className="text-2xl font-[family-name:var(--font-display)] font-extrabold text-[var(--color-orange)] leading-none">
        +{remaining}
      </span>
      <span className="text-xs font-semibold text-[var(--color-text-secondary)] group-hover:text-[var(--color-orange)] transition-colors">
        See all exhibitions →
      </span>
    </Link>
  );
}
