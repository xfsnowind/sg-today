import Link from "next/link";

const LINKS = [
  { label: "About", href: "/about" },
  { label: "Contact", href: "/contact" },
  { label: "Feedback", href: "/feedback" },
  { label: "This Weekend", href: "/events/weekend" },
  { label: "Family", href: "/events/today/family" },
  { label: "Concerts", href: "/events/today/music" },
  { label: "Workshops", href: "/events/week/workshops" },
];

export function Footer() {
  return (
    <footer className="max-w-[1280px] mx-auto px-6 py-6 border-t border-[var(--color-border)]">
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
        <span className="text-sm text-[var(--color-text-muted)]">&copy; 2026 SG Today</span>
        <div className="flex items-center gap-4">
          {LINKS.map((link) => (
            <Link
              key={link.label}
              href={link.href}
              className="text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-orange)] transition-colors"
            >
              {link.label}
            </Link>
          ))}
        </div>
      </div>
    </footer>
  );
}
