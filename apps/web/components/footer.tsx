import Link from "next/link";
import { CookieNotice } from "./cookie-notice";

const LINKS = [
  { label: "About", href: "/about" },
  { label: "Privacy", href: "/privacy" },
  { label: "FAQ", href: "/faq" },
  { label: "Contact", href: "/contact" },
  { label: "Feedback", href: "/feedback" },
  { label: "This Weekend", href: "/events/weekend" },
  { label: "Family", href: "/events/today/family" },
  { label: "Concerts", href: "/events/today/music" },
];

const SOCIAL = [
  { label: "Instagram", href: "https://www.instagram.com/sgtoday.sg" },
  {
    label: "小红书",
    href: "https://www.xiaohongshu.com/user/profile/6990235d000000002101375b",
  },
];

export function Footer() {
  return (
    <footer className="max-w-[1280px] mx-auto px-6 py-6 border-t border-[var(--color-border)]">
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
        <span className="text-sm text-[var(--color-text-muted)] order-2 sm:order-1">
          &copy; 2026 SG Today
        </span>
        <nav
          aria-label="Footer"
          className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 order-1 sm:order-2"
        >
          {LINKS.map((link) => (
            <Link
              key={link.label}
              href={link.href}
              className="text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-orange)] transition-colors whitespace-nowrap"
            >
              {link.label}
            </Link>
          ))}
          <span aria-hidden className="text-[var(--color-border)] hidden sm:inline">
            ·
          </span>
          {SOCIAL.map((s) => (
            <a
              key={s.label}
              href={s.href}
              target="_blank"
              rel="me noopener noreferrer"
              className="text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-orange)] transition-colors whitespace-nowrap"
            >
              {s.label}
            </a>
          ))}
        </nav>
      </div>
      <CookieNotice />
    </footer>
  );
}
