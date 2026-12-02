"use client";

import { Link } from "@/i18n/navigation";
import { useTranslations } from "next-intl";
import { trackEvent } from "@sg-today/analytics";
import { SOCIAL_LINKS } from "@/lib/social-links";
import { buildSocialOutboundUrl } from "@/lib/url-utils";
import { CookieNotice } from "./cookie-notice";
import { LocaleSwitcher } from "./locale-switcher";
import { useNow } from "@/lib/render-clock";

export function Footer() {
  const t = useTranslations("footer");
  // Render clock: a page prerendered on 31 Dec must still hydrate on 1 Jan.
  const year = useNow().getFullYear();

  const LINKS = [
    { labelKey: "about" as const, href: "/about" },
    { labelKey: "privacy" as const, href: "/privacy" },
    { labelKey: "faq" as const, href: "/faq" },
    { labelKey: "contact" as const, href: "/contact" },
    { labelKey: "feedback" as const, href: "/feedback" },
    { labelKey: "thisWeekend" as const, href: "/events/weekend" },
    { labelKey: "family" as const, href: "/events/today/family" },
    { labelKey: "concerts" as const, href: "/events/today/music" },
  ];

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
          {t("copyright", { year })}
        </span>
        <nav
          aria-label={t("ariaLabel")}
          className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 order-1 sm:order-1"
        >
          {LINKS.map((link) => (
            <Link
              key={link.labelKey}
              href={link.href}
              className="text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-orange)] transition-colors whitespace-nowrap"
            >
              {t(link.labelKey)}
            </Link>
          ))}
          <span aria-hidden className="text-[var(--color-border)] hidden sm:inline">
            ·
          </span>
          {SOCIAL_LINKS.map((s) => {
            const network = s.label === "小红书" ? "xiaohongshu" : s.label.toLowerCase();
            return (
              <a
                key={s.label}
                href={buildSocialOutboundUrl(s.href, network)}
                target="_blank"
                rel="me noopener noreferrer"
                onClick={() => trackEvent("footer_social_click", { network })}
                className="text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-orange)] transition-colors whitespace-nowrap"
              >
                {s.label}
              </a>
            );
          })}
          <LocaleSwitcher variant="footer" />
        </nav>
      </div>
      {/*
        NewName.ai listing badge. Their detector scans the homepage for this
        exact embed, so it stays verbatim: the data attribute, `?ref=`, and a
        plain <img> — next/image would rewrite src to /_next/image?url=….
        The image request is disclosed on /privacy.
      */}
      <div className="mt-4 flex justify-center">
        <a
          href="https://newname.ai/badge?ref=sg-today"
          target="_blank"
          rel="noopener"
          data-newname-badge="sg-today"
        >
          {/* oxlint-disable-next-line nextjs/no-img-element */}
          <img
            src="https://newname.ai/badge/listed-light.svg"
            alt="Listed on NewName.ai"
            width={200}
            height={54}
            loading="lazy"
          />
        </a>
      </div>
      <CookieNotice />
    </footer>
  );
}
