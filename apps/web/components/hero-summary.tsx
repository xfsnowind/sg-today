import type { Event } from "@sg-today/types";

// Server-rendered H1 + tight stat-row subtitle.
// Mounted on `/`, `/events/[date]`, `/events/[date]/[category]` so non-JS LLM
// crawlers and Google's first pass see the H1 + a citable single-sentence fact
// without depending on client hydration. The matching client copy in
// home-client.tsx is hidden via `hideHero` to avoid double-render.
//
// SG Today is an indexing page — it surfaces what's on, it does not compare
// pricing across providers. The hero deliberately reports a single statistic
// (total event count) and lets each event card carry its own price detail.
export function HeroSummary({
  events: _events,
  totalCount,
  variant,
  dateLabel,
  categoryLabel,
  lastRefreshedISO,
}: {
  events: Event[];
  totalCount: number;
  variant: "home" | "date" | "date-category";
  dateLabel: string;
  categoryLabel?: string;
  // ISO timestamp of the most recent successful scraper run (#108-MIN).
  // Wired through from `app/page.tsx` → `scraper_runs.finished_at`. When
  // present and recent, surfaces a tight "Updated NNm ago" inline next to
  // the existing `{N events}` tail. NOT a new lede.
  lastRefreshedISO?: string | null;
}) {
  const refreshedAgo = formatRefreshedAgo(lastRefreshedISO);
  const heading =
    variant === "home" ? (
      <>
        What&apos;s on in Singapore{" "}
        <span className="text-[var(--color-orange)]">{dateLabel.toLowerCase()}</span>
      </>
    ) : variant === "date" ? (
      <>
        Singapore Events <span className="text-[var(--color-orange)]">{dateLabel}</span>
      </>
    ) : (
      <>
        <span className="text-[var(--color-orange)]">{categoryLabel}</span> Events in Singapore{" "}
        {dateLabel}
      </>
    );

  return (
    <div className="max-w-[1200px] mx-auto px-4 sm:px-10 pt-10 pb-2">
      <h1 className="font-[family-name:var(--font-display)] text-4xl sm:text-5xl font-black tracking-tight leading-[1.1]">
        {heading}
        {totalCount > 0 && (
          // Inline stat tail — sits at the end of the H1's last wrapped line
          // on every viewport. aria-hidden because the citation sr-only
          // sentence below already conveys the count to screen readers; we
          // don't want SR to hear "42" twice.
          <span
            aria-hidden
            className="ml-2 sm:ml-3 align-baseline whitespace-nowrap font-normal tracking-normal text-base sm:text-lg text-[var(--color-text-secondary)]"
          >
            <span className="font-bold text-[var(--color-green)] tabular-nums">{totalCount}</span>{" "}
            <span>events</span>
            {refreshedAgo && (
              // Inline freshness signal — sits in the same stat row, muted.
              // Not a new lede; just enough for crawlers and humans to see
              // the data is fresh without scrolling (#108-MIN).
              <>
                {" "}
                <span className="text-[var(--color-text-muted)]">·</span>{" "}
                <span className="text-[var(--color-text-muted)] tabular-nums">
                  Updated {refreshedAgo}
                </span>
              </>
            )}
          </span>
        )}
      </h1>
      {totalCount === 0 && (
        <p className="mt-3 text-base text-[var(--color-text-secondary)]">
          No events {dateLabel.toLowerCase()} — try a different date.
        </p>
      )}
      {totalCount > 0 && (
        // Citation-friendly sentence for LLM crawlers and search engines.
        // Visually hidden but in DOM, so GPTBot/ClaudeBot/PerplexityBot and
        // Google can quote it without competing with the visible stat row.
        // `data-speakable` flags this paragraph for the page's
        // SpeakableSpecification (#102) so voice assistants and AI overviews
        // pick it as the answer. Mirrors the visible "indexing page, no price
        // comparison" stance.
        <p className="sr-only" data-speakable>
          {citationSentence({ totalCount, variant, dateLabel, categoryLabel })}
        </p>
      )}
    </div>
  );
}

// Compact relative-time helper for the inline "Updated NNm ago" tail.
// Returns null when the timestamp is missing or unparseable so the caller
// renders nothing — we don't want to surface a dud freshness pill on errors.
// Buckets: <60s "just now", <60m "Nm ago", <24h "Nh ago", else "Nd ago".
export function formatRefreshedAgo(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const deltaMs = Date.now() - t;
  if (deltaMs < 0) return null;
  const seconds = Math.floor(deltaMs / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function citationSentence({
  totalCount,
  variant,
  dateLabel,
  categoryLabel,
}: {
  totalCount: number;
  variant: "home" | "date" | "date-category";
  dateLabel: string;
  categoryLabel?: string;
}): string {
  const subject =
    variant === "date-category" && categoryLabel
      ? `${totalCount} ${categoryLabel.toLowerCase()} events`
      : `${totalCount} things to do`;
  return `${subject} in Singapore ${dateLabel.toLowerCase()}, refreshed every 6 hours from 20+ official sources.`;
}
