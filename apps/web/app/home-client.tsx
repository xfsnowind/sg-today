"use client";

import { useState, useCallback, useEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { getEvents } from "@sg-today/supabase-client";
import { trackEvent } from "@sg-today/analytics";
import type { Event, DateFilter } from "@sg-today/types";
import { Nav } from "@/components/nav";
import { DatePills } from "@/components/date-pills";
import { CategoryTabs } from "@/components/category-tabs";
import { TimeSections } from "@/components/time-section";
import { LoadMore } from "@/components/load-more";
import { Footer } from "@/components/footer";
import { OpenToday } from "@/components/open-today";
import { ScrollToTop } from "@/components/scroll-to-top";
import { MobileFilters } from "@/components/mobile-filters";

// supabase-js (incl. auth-js / SIWE) is ~35 KB gzipped that we don't need
// before the user changes a filter. Defer the import so it doesn't sit on
// the LCP critical path — admin pages still import @/lib/supabase
// synchronously, but those routes aren't perf-critical.
async function loadSupabase() {
  const { getSupabase } = await import("@/lib/supabase");
  return getSupabase();
}

const PAGE_SIZE = 200;
const VALID_DATES: DateFilter[] = ["today", "tomorrow", "weekend", "week", "next-week", "past"];

interface HomeClientProps {
  initialEvents: Event[];
  initialCount: number;
  initialDate?: DateFilter;
  initialCategory?: string;
}

function HomeClientInner({
  initialEvents,
  initialCount,
  initialDate,
  initialCategory,
}: HomeClientProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [events, setEvents] = useState<Event[]>(initialEvents);
  const [totalCount, setTotalCount] = useState(initialCount);
  const [fetchError, setFetchError] = useState(false);
  const [date, setDateState] = useState<DateFilter>(() => {
    if (initialDate) return initialDate;
    const d = searchParams.get("date") as DateFilter;
    return VALID_DATES.includes(d) ? d : "today";
  });
  const [category, setCategoryState] = useState(
    () => initialCategory ?? searchParams.get("category") ?? "all",
  );
  const [search, setSearchState] = useState(() => searchParams.get("search") ?? "");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);

  // Dev-only: mock current datetime via ?mockDate=YYYY-MM-DDTHH:mm:ss (treated as SGT)
  const mockDateParam =
    process.env.NODE_ENV !== "production" ? (searchParams.get("mockDate") ?? undefined) : undefined;
  const mockNow = mockDateParam ? new Date(mockDateParam + "+08:00") : undefined;
  const validMockNow = mockNow && !isNaN(mockNow.getTime()) ? mockNow : undefined;

  // Skip first fetch — initial data is pre-loaded from server
  const hasMounted = useRef(false);

  function updateURL(newDate: DateFilter, newCategory: string, newSearch: string) {
    const params = new URLSearchParams();
    if (newDate !== "today") params.set("date", newDate);
    if (newCategory !== "all") params.set("category", newCategory);
    if (newSearch) params.set("search", newSearch);
    if (mockDateParam) params.set("mockDate", mockDateParam);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    if (typeof window !== "undefined") {
      // @next/third-parties/google auto-fires `page_view` on every route
      // change, so emit a distinct `filter_view` here to avoid double-firing
      // page_view while still recording filter context.
      trackEvent("filter_view", {
        page_location: window.location.origin + (qs ? `${pathname}?${qs}` : pathname),
        filter_date: newDate,
        filter_category: newCategory,
      });
    }
  }

  function setDate(newDate: DateFilter) {
    trackEvent("filter_change", { filter_type: "date", old_value: date, new_value: newDate });
    setDateState(newDate);
    updateURL(newDate, category, search);
  }

  function setCategory(newCategory: string) {
    trackEvent("filter_change", {
      filter_type: "category",
      old_value: category,
      new_value: newCategory,
    });
    setCategoryState(newCategory);
    updateURL(date, newCategory, search);
  }

  function setSearch(newSearch: string) {
    setSearchState(newSearch);
    updateURL(date, category, newSearch);
  }

  const fetchEvents = useCallback(
    async (reset: boolean) => {
      setLoading(true);
      setFetchError(false);
      const newOffset = reset ? 0 : offset;
      try {
        const { data, count } = await getEvents(await loadSupabase(), {
          date,
          category: search || category === "all" ? undefined : category,
          search: search || undefined,
          offset: newOffset,
          limit: PAGE_SIZE,
          mockDate: mockDateParam,
        });
        if (reset) {
          setEvents(data);
          setOffset(PAGE_SIZE);
        } else {
          setEvents((prev) => [...prev, ...data]);
          setOffset(newOffset + PAGE_SIZE);
        }
        setTotalCount(count);
        if (search) trackEvent("view_search_results", { search_term: search, result_count: count });
      } catch (err) {
        console.error("Failed to fetch events:", err);
        setFetchError(true);
        trackEvent("fetch_error", {
          source: "events",
          message: err instanceof Error ? err.message : String(err),
          date_filter: date,
          category,
          has_search: !!search,
        });
      } finally {
        setLoading(false);
      }
    },
    [date, category, search, offset, mockDateParam],
  );

  // Always fetch fresh data on mount and when filters change.
  // SSR data (initialEvents) is shown instantly for fast first paint,
  // but the client fetch ensures data is never stale after a page refresh.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!hasMounted.current) {
      hasMounted.current = true;
    }
    fetchEvents(true);
  }, [date, category, search]);

  // Scroll-depth milestones (25/50/75/100). Fires once per filter combo.
  useEffect(() => {
    const fired = new Set<number>();
    const onScroll = () => {
      const docHeight = document.documentElement.scrollHeight;
      const viewport = window.innerHeight;
      if (docHeight <= viewport) return;
      const pct = Math.round(((window.scrollY + viewport) / docHeight) * 100);
      for (const m of [25, 50, 75, 100]) {
        if (pct >= m && !fired.has(m)) {
          fired.add(m);
          trackEvent("scroll_depth", { percent: m, date_filter: date, category });
        }
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [date, category]);

  const dateLabel = (() => {
    const mockSuffix = validMockNow
      ? ` (${validMockNow.toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Singapore" })})`
      : "";
    if (date === "today") return `today${mockSuffix}`;
    if (date === "tomorrow") return `tomorrow${mockSuffix}`;
    if (date === "weekend") return "this weekend";
    if (date === "next-week") return "next week";
    if (date === "week") return "this week";
    return "this week";
  })();

  return (
    <div className="min-h-screen bg-white">
      <Nav onSearch={setSearch} initialSearch={search} />

      <div className="max-w-[1200px] mx-auto px-4 sm:px-10 pt-10 pb-2">
        <h1 className="font-[family-name:var(--font-display)] text-4xl sm:text-5xl font-black tracking-tight leading-[1.1]">
          {date === "past" ? (
            <>
              Past <span className="text-[var(--color-text-muted)]">events</span>
            </>
          ) : (
            <>
              What&apos;s on <span className="text-[var(--color-orange)]">{dateLabel}</span>
            </>
          )}
        </h1>
        {totalCount > 0 ? (
          <div className="mt-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm sm:text-base text-[var(--color-text-muted)]">
              <span>
                <span className="font-semibold text-[var(--color-text-secondary)]">
                  {totalCount}
                </span>{" "}
                things to do
              </span>
              {events.some((e) => e.is_free) && (
                <>
                  <span aria-hidden>·</span>
                  <span>
                    <span className="font-semibold text-emerald-600">
                      {events.filter((e) => e.is_free).length}
                    </span>{" "}
                    free
                  </span>
                </>
              )}
              <span aria-hidden>·</span>
              <span>20+ sources</span>
              <span aria-hidden>·</span>
              <span>refreshed every 6 hours</span>
            </div>
            <p className="mt-1 text-xs text-[var(--color-text-muted)]">
              Always free to use — no signup, no tickets sold here.
            </p>
          </div>
        ) : (
          <p className="text-[var(--color-text-muted)] mt-2 text-base">
            Browse Singapore events from 20+ official sources — always free, no signup.
          </p>
        )}
      </div>

      <div className="sticky top-14 z-40 bg-white/90 backdrop-blur-md border-b border-[var(--color-border)]">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-10 py-2 sm:py-4">
          <div className="sm:hidden">
            <MobileFilters
              date={date}
              category={category}
              onDateChange={setDate}
              onCategoryChange={setCategory}
              mockNow={validMockNow}
            />
          </div>
          <div className="hidden sm:block space-y-3">
            <DatePills active={date} onChange={setDate} mockNow={validMockNow} />
            <CategoryTabs active={category} onChange={setCategory} />
          </div>
        </div>
      </div>

      <div className="max-w-[1200px] mx-auto px-4 sm:px-10 pt-10 pb-8 relative">
        {loading && (
          <div
            className="absolute inset-0 z-10 flex items-start justify-center pt-24"
            role="status"
            aria-live="polite"
          >
            <div className="flex items-center gap-3 px-5 py-3 rounded-full bg-white/90 shadow-lg shadow-black/5 backdrop-blur-sm border border-[var(--color-border)]">
              <svg
                className="h-4 w-4 animate-spin text-[var(--color-orange)]"
                viewBox="0 0 24 24"
                fill="none"
              >
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="3"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                />
              </svg>
              <span className="text-sm font-medium text-[var(--color-text-secondary)]">
                {search ? `Searching for “${search}”…` : "Loading events…"}
              </span>
            </div>
          </div>
        )}
        <div
          className={
            loading
              ? "opacity-40 transition-opacity duration-200"
              : "transition-opacity duration-200"
          }
        >
          {events.length > 0 ? (
            <>
              <OpenToday events={events} mockNow={validMockNow} dateFilter={date} />
              <TimeSections events={events} dateFilter={date} mockNow={validMockNow} />
            </>
          ) : loading ? null : fetchError ? (
            <div className="text-center py-20">
              <p className="text-[var(--color-text-muted)] text-lg">Couldn’t load events</p>
              <p className="mt-2 text-sm text-[var(--color-text-muted)]">
                Something didn’t go through. Check your connection and try again.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <button
                  onClick={() => void fetchEvents(true)}
                  className="text-xs font-medium px-4 py-1.5 rounded-full bg-[var(--color-orange)] text-white hover:opacity-90 transition-opacity"
                >
                  Retry
                </button>
              </div>
            </div>
          ) : search ? (
            <div className="text-center py-20">
              <p className="text-[var(--color-text-muted)] text-lg">No matches for “{search}”</p>
              <p className="mt-2 text-sm text-[var(--color-text-muted)]">
                Try a venue name like “Esplanade” or a category like “jazz”.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <button
                  onClick={() => {
                    trackEvent("empty_state_recovery", {
                      action: "clear_search",
                      from_search: search,
                    });
                    setSearch("");
                  }}
                  className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:bg-[var(--color-surface)] text-[var(--color-text-secondary)] transition-colors"
                >
                  Clear search
                </button>
              </div>
            </div>
          ) : (
            <div className="text-center py-20">
              <p className="text-[var(--color-text-muted)] text-lg">Nothing here yet</p>
              <p className="mt-2 text-sm text-[var(--color-text-muted)]">
                No events match your filters. These usually have plenty:
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <button
                  onClick={() => {
                    trackEvent("empty_state_recovery", {
                      action: "weekend_all",
                      from_date: date,
                      from_category: category,
                    });
                    setDate("weekend");
                    setCategory("all");
                  }}
                  className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:bg-[var(--color-surface)] text-[var(--color-text-secondary)] transition-colors"
                >
                  This weekend
                </button>
                <button
                  onClick={() => {
                    trackEvent("empty_state_recovery", {
                      action: "today_all",
                      from_date: date,
                      from_category: category,
                    });
                    setDate("today");
                    setCategory("all");
                  }}
                  className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:bg-[var(--color-surface)] text-[var(--color-text-secondary)] transition-colors"
                >
                  Today, all categories
                </button>
                <button
                  onClick={() => {
                    trackEvent("empty_state_recovery", {
                      action: "week_all",
                      from_date: date,
                      from_category: category,
                    });
                    setDate("week");
                    setCategory("all");
                  }}
                  className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:bg-[var(--color-surface)] text-[var(--color-text-secondary)] transition-colors"
                >
                  This week
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {events.length < totalCount && (
        <div className="max-w-[1200px] mx-auto px-6 sm:px-10 pb-12">
          <LoadMore
            onClick={() => {
              trackEvent("load_more_click", {
                current_offset: offset,
                total_count: totalCount,
                date_filter: date,
                category,
              });
              void fetchEvents(false);
            }}
            loading={loading}
          />
        </div>
      )}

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
              <a
                href="/events/today"
                className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:border-[var(--color-orange)]/40 hover:text-[var(--color-orange)] text-[var(--color-text-secondary)] transition-colors"
              >
                Today
              </a>
              <a
                href="/events/tomorrow"
                className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:border-[var(--color-orange)]/40 hover:text-[var(--color-orange)] text-[var(--color-text-secondary)] transition-colors"
              >
                Tomorrow
              </a>
              <a
                href="/events/weekend"
                className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:border-[var(--color-orange)]/40 hover:text-[var(--color-orange)] text-[var(--color-text-secondary)] transition-colors"
              >
                This Weekend
              </a>
              <a
                href="/events/week"
                className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:border-[var(--color-orange)]/40 hover:text-[var(--color-orange)] text-[var(--color-text-secondary)] transition-colors"
              >
                This Week
              </a>
              <a
                href="/events/next-week"
                className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:border-[var(--color-orange)]/40 hover:text-[var(--color-orange)] text-[var(--color-text-secondary)] transition-colors"
              >
                Next Week
              </a>
            </div>
          </div>
          <div>
            <h3 className="text-xs font-medium text-[var(--color-text-muted)] mb-2">
              By category (today)
            </h3>
            <div className="flex flex-wrap gap-2">
              <a
                href="/events/today/music"
                className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:border-[var(--color-orange)]/40 hover:text-[var(--color-orange)] text-[var(--color-text-secondary)] transition-colors"
              >
                Music & Nightlife
              </a>
              <a
                href="/events/today/arts"
                className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:border-[var(--color-orange)]/40 hover:text-[var(--color-orange)] text-[var(--color-text-secondary)] transition-colors"
              >
                Arts & Culture
              </a>
              <a
                href="/events/today/food"
                className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:border-[var(--color-orange)]/40 hover:text-[var(--color-orange)] text-[var(--color-text-secondary)] transition-colors"
              >
                Food & Drink
              </a>
              <a
                href="/events/today/sports"
                className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:border-[var(--color-orange)]/40 hover:text-[var(--color-orange)] text-[var(--color-text-secondary)] transition-colors"
              >
                Sports & Fitness
              </a>
              <a
                href="/events/today/family"
                className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:border-[var(--color-orange)]/40 hover:text-[var(--color-orange)] text-[var(--color-text-secondary)] transition-colors"
              >
                Family & Kids
              </a>
              <a
                href="/events/today/workshops"
                className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:border-[var(--color-orange)]/40 hover:text-[var(--color-orange)] text-[var(--color-text-secondary)] transition-colors"
              >
                Workshops & Classes
              </a>
            </div>
          </div>
        </div>
      </nav>

      <Footer />
      <ScrollToTop />
    </div>
  );
}

export default function HomeClient(props: HomeClientProps) {
  return (
    <Suspense>
      <HomeClientInner {...props} />
    </Suspense>
  );
}
