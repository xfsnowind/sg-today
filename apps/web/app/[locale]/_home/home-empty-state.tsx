import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { trackEvent } from "@sg-today/analytics";
import type { DateFilter } from "@sg-today/types";
import { Link } from "@/i18n/navigation";
import { presetOf, type FilterPatch, type HomeFilters } from "./home-filters";

type EmptyState = { kind: "error" } | { kind: "noMatch"; term: string } | { kind: "nothing" };

/**
 * What to say where the list would be, or null when something on screen
 * already answers: cards, the loading overlay, or a concert that matches the
 * search.
 *
 * The concert rail reads without a date bound, so a search can find nothing in
 * the date window and still match a concert: "jay chou" and "bts" each matched
 * zero events and one concert (2026-09-12). "No matches for jay chou" above a
 * Jay Chou card would contradict the page. With no search the rail is an
 * unrelated shelf, and "Nothing here yet" is still true for the day picked.
 *
 * `concertCount` is what the reads returned, not what the rail shows. The rail
 * also drops a show that began since the read, so in the minutes after its only
 * match starts this says nothing. That costs less than a second copy of the
 * rail's rule.
 */
export function emptyStateOf(shown: {
  eventCount: number;
  concertCount: number;
  loading: boolean;
  fetchError: boolean;
  search: string;
}): EmptyState | null {
  if (shown.eventCount > 0 || shown.loading) return null;
  if (shown.fetchError) return { kind: "error" };
  if (!shown.search) return { kind: "nothing" };
  return shown.concertCount > 0 ? null : { kind: "noMatch", term: shown.search };
}

/** Views that usually have plenty, for a visitor whose filters match nothing. */
const BROWSE_RECOVERY = [
  { action: "weekend_all", date: "weekend", label: "chipWeekend" },
  { action: "today_all", date: "today", label: "chipTodayAll" },
  { action: "week_all", date: "week", label: "chipWeek" },
] as const;

function RecoveryChip({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:bg-[var(--color-surface)] text-[var(--color-text-secondary)] transition-colors"
    >
      {children}
    </button>
  );
}

function ReadFailed({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations("home");
  return (
    <div className="text-center py-20">
      {/* Audit #122: one line, with a /contact link so a failure that lasts
          reaches us as feedback. */}
      <p className="text-[var(--color-text-muted)] text-lg">
        {t("errorPre")}{" "}
        <Link
          href="/contact"
          className="underline decoration-[var(--color-orange)] underline-offset-2 hover:text-[var(--color-orange)] transition-colors"
        >
          {t("errorLink")}
        </Link>
        {t("errorPost")}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <button
          onClick={onRetry}
          className="text-xs font-medium px-4 py-1.5 rounded-full bg-[var(--color-orange)] text-white hover:opacity-90 transition-opacity"
        >
          {t("retry")}
        </button>
      </div>
    </div>
  );
}

function NoMatch({
  term,
  date,
  onApply,
  onClearSearch,
}: {
  term: string;
  date: DateFilter;
  onApply: (patch: FilterPatch) => void;
  onClearSearch: () => void;
}) {
  const t = useTranslations("home");
  return (
    <div className="text-center py-20">
      <p className="text-[var(--color-text-muted)] text-lg">{t("noMatches", { term })}</p>
      <p className="mt-2 text-sm text-[var(--color-text-muted)]">{t("noMatchesHint")}</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {/* Audit #123: the same search over a wider window, before the visitor
            has to clear it and start over. */}
        {date !== "week" && (
          <button
            onClick={() => {
              trackEvent("empty_state_recovery", {
                action: "search_all_dates",
                from_search: term,
                from_date: date,
              });
              onApply({ date: "week" });
            }}
            className="text-xs font-medium px-3 py-1.5 rounded-full bg-[var(--color-orange)] text-white hover:opacity-90 transition-opacity"
          >
            {t("searchAllDates")}
          </button>
        )}
        <RecoveryChip
          onClick={() => {
            trackEvent("empty_state_recovery", { action: "clear_search", from_search: term });
            onClearSearch();
          }}
        >
          {t("clearSearch")}
        </RecoveryChip>
      </div>
    </div>
  );
}

function NothingHere({
  date,
  category,
  onApply,
}: {
  date: DateFilter;
  category: string;
  onApply: (patch: FilterPatch) => void;
}) {
  const t = useTranslations("home");
  return (
    <div className="text-center py-20">
      <p className="text-[var(--color-text-muted)] text-lg">{t("nothingHere")}</p>
      <p className="mt-2 text-sm text-[var(--color-text-muted)]">{t("nothingHereHint")}</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {BROWSE_RECOVERY.map((view) => (
          <RecoveryChip
            key={view.action}
            onClick={() => {
              trackEvent("empty_state_recovery", {
                action: view.action,
                from_date: date,
                from_category: category,
              });
              onApply({ date: view.date, category: "all" });
            }}
          >
            {t(view.label)}
          </RecoveryChip>
        ))}
      </div>
    </div>
  );
}

export function HomeEmptyState({
  state,
  filters,
  onApply,
  onClearSearch,
  onRetry,
}: {
  state: EmptyState;
  filters: HomeFilters;
  onApply: (patch: FilterPatch) => void;
  onClearSearch: () => void;
  onRetry: () => void;
}) {
  const date = presetOf(filters.when);
  switch (state.kind) {
    case "error":
      return <ReadFailed onRetry={onRetry} />;
    case "noMatch":
      return (
        <NoMatch term={state.term} date={date} onApply={onApply} onClearSearch={onClearSearch} />
      );
    case "nothing":
      return <NothingHere date={date} category={filters.category} onApply={onApply} />;
  }
}
