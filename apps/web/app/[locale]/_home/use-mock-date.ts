import { useMemo } from "react";
import { useSearchParams } from "next/navigation";

/**
 * `?mockDate=YYYY-MM-DDTHH:mm:ss` (SGT) moves the page's clock. Development
 * only: production ignores it.
 *
 * Read from the raw query, not the hydration-safe one: the dev server renders
 * per request with the query, and the first read must carry the mocked date.
 */
export function useMockDate(): { mockDate: string | undefined; mockNow: Date | undefined } {
  const params = useSearchParams();
  const mockDate =
    process.env.NODE_ENV !== "production" ? (params.get("mockDate") ?? undefined) : undefined;
  const mockNow = useMemo(() => {
    const now = mockDate ? new Date(mockDate + "+08:00") : undefined;
    return now && !isNaN(now.getTime()) ? now : undefined;
  }, [mockDate]);
  return { mockDate, mockNow };
}
