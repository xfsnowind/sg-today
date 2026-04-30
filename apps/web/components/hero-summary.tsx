import type { Event } from "@sg-today/types";

// Server-rendered H1 + answer-shaped lead sentence + last-refreshed timestamp.
// Mounted on `/`, `/events/[date]`, `/events/[date]/[category]` so non-JS LLM
// crawlers and Google's first pass see the H1 + a citable single-sentence fact
// without depending on client hydration. The matching client copy in
// home-client.tsx is hidden via `hideHero` to avoid double-render.
export function HeroSummary({
  events,
  totalCount,
  variant,
  dateLabel,
  categoryLabel,
}: {
  events: Event[];
  totalCount: number;
  variant: "home" | "date" | "date-category";
  dateLabel: string;
  categoryLabel?: string;
}) {
  const freeCount = events.filter((e) => e.is_free).length;
  const lastRefreshed = newestUpdatedAt(events);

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

  const lead = buildLead({
    variant,
    totalCount,
    freeCount,
    dateLabel,
    categoryLabel,
  });

  return (
    <div className="max-w-[1200px] mx-auto px-4 sm:px-10 pt-10 pb-2">
      <h1 className="font-[family-name:var(--font-display)] text-4xl sm:text-5xl font-black tracking-tight leading-[1.1]">
        {heading}
      </h1>
      <p className="mt-3 text-sm sm:text-base text-[var(--color-text-secondary)] max-w-3xl">
        {lead}
      </p>
      {lastRefreshed && (
        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
          Last refreshed{" "}
          <time dateTime={lastRefreshed.toISOString()}>{formatSgt(lastRefreshed)}</time> · sourced
          from Eventbrite, SISTIC, NParks, OnePA, Esplanade, NLB, Sentosa, the National Gallery and
          16+ more.
        </p>
      )}
    </div>
  );
}

function buildLead({
  variant,
  totalCount,
  freeCount,
  dateLabel,
  categoryLabel,
}: {
  variant: "home" | "date" | "date-category";
  totalCount: number;
  freeCount: number;
  dateLabel: string;
  categoryLabel?: string;
}): string {
  const free = freeCount > 0 ? `, ${freeCount} of them free` : "";
  if (variant === "home" || variant === "date") {
    if (totalCount === 0) {
      return `Browse Singapore events from 20+ official sources, refreshed every 6 hours — always free, no signup, no tickets sold here.`;
    }
    return `${totalCount} things to do in Singapore ${dateLabel.toLowerCase()}${free}, refreshed every 6 hours from 20+ official sources. Always free, no signup, no tickets sold here.`;
  }
  if (totalCount === 0) {
    return `Browse ${categoryLabel?.toLowerCase() ?? "all"} events in Singapore ${dateLabel.toLowerCase()} from 20+ official sources, refreshed every 6 hours — always free, no signup.`;
  }
  return `${totalCount} ${categoryLabel?.toLowerCase() ?? ""} events in Singapore ${dateLabel.toLowerCase()}${free}, refreshed every 6 hours from 20+ official sources.`;
}

function newestUpdatedAt(events: Event[]): Date | null {
  let max: number | null = null;
  for (const e of events) {
    const t = e.updated_at ? Date.parse(e.updated_at) : NaN;
    if (!isNaN(t) && (max === null || t > max)) max = t;
  }
  return max === null ? null : new Date(max);
}

function formatSgt(d: Date): string {
  return d.toLocaleString("en-SG", {
    timeZone: "Asia/Singapore",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}
