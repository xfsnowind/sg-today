// Server-rendered "Browse all events" hub link grid (5 dates + 6 categories).
// Lifted out of home-client.tsx so the 11 hub links live in SSR HTML for
// non-JS crawlers. The matching client copy is hidden via `hideBrowseAll`.
export function BrowseAllNav() {
  return (
    <nav
      aria-label="Browse all"
      className="max-w-[1200px] mx-auto px-6 sm:px-10 pt-6 pb-12 border-t border-[var(--color-border)] mt-4"
    >
      <h2 className="text-sm font-semibold uppercase tracking-wide text-[var(--color-text-muted)] mb-4">
        Browse all events
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-12 gap-y-6">
        <div>
          <h3 className="text-xs font-medium text-[var(--color-text-muted)] mb-2">By date</h3>
          <div className="flex flex-wrap gap-2">
            {DATE_LINKS.map((l) => (
              <a key={l.href} href={l.href} className={LINK_CLS} data-browse-all="date">
                {l.label}
              </a>
            ))}
          </div>
        </div>
        <div>
          <h3 className="text-xs font-medium text-[var(--color-text-muted)] mb-2">
            By category (today)
          </h3>
          <div className="flex flex-wrap gap-2">
            {CATEGORY_LINKS.map((l) => (
              <a key={l.href} href={l.href} className={LINK_CLS} data-browse-all="category">
                {l.label}
              </a>
            ))}
          </div>
        </div>
      </div>
    </nav>
  );
}

const LINK_CLS =
  "text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:border-[var(--color-orange)]/40 hover:text-[var(--color-orange)] text-[var(--color-text-secondary)] transition-colors";

const DATE_LINKS = [
  { href: "/events/today", label: "Today" },
  { href: "/events/tomorrow", label: "Tomorrow" },
  { href: "/events/weekend", label: "This Weekend" },
  { href: "/events/week", label: "This Week" },
  { href: "/events/next-week", label: "Next Week" },
];

const CATEGORY_LINKS = [
  { href: "/events/today/music", label: "Music & Nightlife" },
  { href: "/events/today/arts", label: "Arts & Culture" },
  { href: "/events/today/food", label: "Food & Drink" },
  { href: "/events/today/sports", label: "Sports & Fitness" },
  { href: "/events/today/family", label: "Family & Kids" },
  { href: "/events/today/workshops", label: "Workshops & Classes" },
];
