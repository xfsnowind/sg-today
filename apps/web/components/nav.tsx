"use client";

import { Link, usePathname as useLocalePathname } from "@/i18n/navigation";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { SOCIAL_LINKS } from "@/lib/social-links";
import { buildSocialOutboundUrl } from "@/lib/url-utils";
import { trackEvent } from "@sg-today/analytics";
import { getSaved, subscribeSaved } from "@/lib/saved-events";
import { SearchBar } from "./search-bar";
import { LocaleSwitcher } from "./locale-switcher";

interface NavProps {
  // Optional. When passed (typically by `home-client`), search input feeds
  // the page's local state so its loading overlay reads the new term
  // immediately. When omitted (default — Nav lives in the root layout),
  // SearchBar self-routes: in place on /exhibitions (?search= on the same
  // path — that page filters client-side), to the locale-aware home page
  // from anywhere else.
  onSearch?: (query: string) => void;
  initialSearch?: string;
}

// Instagram brand gradient — Instagram's own brand-asset spec (top-right
// yellow #FCAF45 → mid pink #E1306C → bottom-left purple #833AB4). Drawn
// as a linearGradient and applied to stroke so the icon reads as
// recognisably "Instagram" against the white nav, matching how the
// Rednote icon carries its own #ff2442 brand fill.
function InstagramIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="sgtoday-ig-gradient" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#833AB4" />
          <stop offset="50%" stopColor="#E1306C" />
          <stop offset="100%" stopColor="#FCAF45" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" stroke="url(#sgtoday-ig-gradient)" />
      <path
        d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"
        stroke="url(#sgtoday-ig-gradient)"
      />
      <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" stroke="url(#sgtoday-ig-gradient)" />
    </svg>
  );
}

// Facebook brand blue — #1877F2 is the official "Facebook Blue" from the
// brand-resource centre, used across their own logo + login button.
function FacebookIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="#1877F2" aria-hidden="true">
      <path d="M22 12c0-5.523-4.477-10-10-10S2 6.477 2 12c0 4.991 3.657 9.128 8.438 9.878V14.89h-2.54V12h2.54V9.797c0-2.506 1.492-3.89 3.777-3.89 1.094 0 2.238.195 2.238.195v2.46h-1.26c-1.243 0-1.63.771-1.63 1.562V12h2.773l-.443 2.89h-2.33v6.988C18.343 21.128 22 16.991 22 12z" />
    </svg>
  );
}

function RednoteIcon() {
  return (
    <span
      aria-hidden="true"
      className="flex items-center justify-center w-[18px] h-[18px] rounded-[4px] bg-[#ff2442] text-white font-bold"
      style={{ fontSize: 10, lineHeight: 1 }}
    >
      红
    </span>
  );
}

const SOCIAL_ICON: Record<string, () => React.ReactElement> = {
  Instagram: InstagramIcon,
  Facebook: FacebookIcon,
  小红书: RednoteIcon,
};

function SavedBadge() {
  // Subtle live counter — "★ 3" — visible only once the user has saved at
  // least one event. We don't link to a /saved page yet (v1 is just the
  // per-card toggle); the badge is the recall affordance + a discoverability
  // signal that the bookmark icon does something. Audit item #9.
  const t = useTranslations("nav");
  const count = useSyncExternalStore(
    subscribeSaved,
    () => getSaved().length,
    () => 0,
  );
  if (count === 0) return null;
  const savedLabel = t("savedAria", { count });
  return (
    <span
      aria-label={savedLabel}
      title={savedLabel}
      className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--color-orange)]/10 text-[var(--color-orange)] tabular-nums"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
      </svg>
      {count}
    </span>
  );
}

export function Nav({ onSearch, initialSearch }: NavProps) {
  const t = useTranslations("nav");
  // Skip rendering on /admin* — those routes have their own dedicated
  // chrome (apps/web/app/admin/layout.tsx) and double-stacking would clash.
  const pathname = usePathname();
  // Before the early return — hooks must run unconditionally.
  const page = useLocalePathname();
  if (pathname?.startsWith("/admin")) return null;

  // Hide the "Exhibitions" / "Concerts" link when the user is already on that
  // page — the link would point to the current page. Decided on the
  // locale-STRIPPED pathname (@/i18n/navigation): next/navigation's raw one is
  // "/en/concerts" while a page is prerendered but "/concerts" in the visitor's
  // browser (English has no URL prefix), so the link was in the HTML and gone
  // on hydration — React #418 on /concerts and /exhibitions (2026-12-02).
  const onExhibitionsPage = page === "/exhibitions";
  const onConcertsPage = page === "/concerts";

  return (
    <nav
      aria-label={t("mainNavAriaLabel")}
      className="sticky top-0 z-50 bg-white/85 backdrop-blur-lg border-b border-[var(--color-border)]"
    >
      <div className="max-w-[1200px] mx-auto px-4 sm:px-10 h-14 flex items-center justify-between gap-4">
        <Link href="/" className="flex items-center gap-0 shrink-0">
          <span className="font-[family-name:var(--font-display)] text-xl font-extrabold bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] bg-clip-text text-transparent">
            SG
          </span>
          <span className="font-[family-name:var(--font-display)] text-xl font-extrabold text-[var(--color-text-secondary)]">
            today
          </span>
        </Link>
        <SearchBar onSearch={onSearch} initialValue={initialSearch} />
        <div className="flex items-center gap-3 shrink-0">
          <SavedBadge />
          <LocaleSwitcher variant="nav" />
          {SOCIAL_LINKS.map((s) => {
            const Icon = SOCIAL_ICON[s.label];
            const network = s.label === "小红书" ? "xiaohongshu" : s.label.toLowerCase();
            return (
              <a
                key={s.label}
                href={buildSocialOutboundUrl(s.href, network, "header")}
                target="_blank"
                rel="me noopener noreferrer"
                aria-label={s.label}
                onClick={() => trackEvent("nav_social_click", { network, placement: "header" })}
                className="inline-flex items-center justify-center h-[18px] text-[var(--color-text-secondary)] hover:text-[var(--color-orange)] transition-colors"
              >
                {Icon ? <Icon /> : s.label}
              </a>
            );
          })}
          {!onExhibitionsPage && (
            <Link
              href="/exhibitions"
              onClick={() => trackEvent("nav_exhibitions_click", { placement: "header" })}
              className="hidden sm:inline text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-orange)] transition-colors"
            >
              {t("exhibitions")}
            </Link>
          )}
          {!onConcertsPage && (
            <Link
              href="/concerts"
              onClick={() => trackEvent("nav_concerts_click", { placement: "header" })}
              className="hidden sm:inline text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-orange)] transition-colors"
            >
              {t("concerts")}
            </Link>
          )}
          <Link
            href="/feedback"
            onClick={() => trackEvent("nav_feedback_click", { placement: "header" })}
            className="hidden sm:inline text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-orange)] transition-colors"
          >
            {t("feedback")}
          </Link>
        </div>
      </div>
    </nav>
  );
}
