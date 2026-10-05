import { Link } from "@/i18n/navigation";

interface RailHeaderProps {
  icon: string;
  title: string;
  countLabel: string;
  href: string;
  seeAllLabel: string;
  onSeeAllClick: () => void;
}

/**
 * Header shared by the homepage rails (concerts, exhibitions). Sized one
 * step below the time-section headers (text-2xl / sm:text-3xl) so a rail
 * reads as a section of its own without competing with the main listing.
 */
export function RailHeader({
  icon,
  title,
  countLabel,
  href,
  seeAllLabel,
  onSeeAllClick,
}: RailHeaderProps) {
  return (
    // Phone: title on its own row, count + see-all share the row under it, so
    // a long title ("Exhibitions & Attractions") never wraps beside the pill.
    // sm+: one row — title, count, see-all pushed right.
    <header className="mb-3 sm:mb-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:flex sm:items-baseline sm:gap-x-2.5">
      <div className="col-span-2 inline-flex min-w-0 items-baseline gap-2">
        <span aria-hidden className="text-lg sm:text-xl leading-none">
          {icon}
        </span>
        <h2 className="font-[family-name:var(--font-display)] font-extrabold text-xl sm:text-2xl leading-tight tracking-tight text-[var(--color-text-primary)]">
          {title}
        </h2>
      </div>
      <p className="text-sm sm:text-base tabular-nums text-[var(--color-text-muted)]">
        {countLabel}
      </p>
      <Link
        href={href}
        onClick={onSeeAllClick}
        className="inline-flex min-h-9 shrink-0 items-center justify-self-end sm:ml-auto sm:self-center rounded-full border border-[var(--color-orange)]/30 bg-[var(--color-surface-warm)] px-3 sm:px-4 text-sm font-semibold text-[var(--color-orange)] transition-colors hover:border-[var(--color-orange)] hover:bg-[var(--color-orange)] hover:text-white"
      >
        {seeAllLabel}
      </Link>
    </header>
  );
}
