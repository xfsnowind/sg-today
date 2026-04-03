const LINKS = [
  { label: "About", href: "/about" },
  { label: "Submit Event", href: "/submit" },
  { label: "API", href: "/api" },
  { label: "Privacy", href: "/privacy" },
  { label: "Contact", href: "/contact" },
];

export function Footer() {
  return (
    <footer className="max-w-[1280px] mx-auto px-6 py-6 border-t border-[var(--color-border)]">
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
        <span className="text-sm text-[var(--color-text-muted)]">
          &copy; 2026 SG Today
        </span>
        <div className="flex items-center gap-4">
          {LINKS.map((link) => (
            <a
              key={link.label}
              href={link.href}
              className="text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-orange)] transition-colors"
            >
              {link.label}
            </a>
          ))}
        </div>
      </div>
    </footer>
  );
}
