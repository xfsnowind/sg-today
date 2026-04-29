import Link from "next/link";
import { SOCIAL_LINKS } from "@/lib/social-links";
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

export function Footer() {
  return (
    <footer className="max-w-[1280px] mx-auto px-6 py-6 border-t border-[var(--color-border)]">
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
        {/*
          Desktop: nav lives on the LEFT, copyright on the right. The
          scroll-to-top FAB occupies the bottom-right corner, and putting
          interactive links there made them hard to tap on mobile / blocked
          them when the FAB hadn't faded yet. Copyright text on the right
          is cosmetic and safely covered.
          Mobile: nav stays on top (order-1) for thumb reachability.
        */}
        <span className="text-sm text-[var(--color-text-muted)] order-2 sm:order-2">
          &copy; 2026 SG Today
        </span>
        <nav
          aria-label="Footer"
          className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 order-1 sm:order-1"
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
          {SOCIAL_LINKS.map((s) => (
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
