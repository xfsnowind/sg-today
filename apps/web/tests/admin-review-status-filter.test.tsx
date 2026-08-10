/**
 * /admin/review must not list dead rows (2026-08-10).
 *
 * Reported symptom: three seemingly identical "Professional Business Networking
 * Session with BNI Ambitious Singapore" cards under ?filter=auto_resolved, two of
 * them on the exact same 13 Aug 2026 08:00-10:00 slot.
 *
 * The data was fine. The organiser had published TWO Eventbrite listings for the
 * same session (source_id 1142164347309 and 1996432026935), so
 * UNIQUE(source, source_id) could not collapse them — and both the cancel-prune
 * and the dedup pass had already done their job:
 *
 *   1142164347309  13 Aug  status=active
 *   1996432026935  13 Aug  status=cancelled   <- delisted upstream
 *   1997146388610  27 Aug  status=active      <- genuinely a different session
 *
 * The review page simply never filtered on `status`, so a cancelled row rendered
 * next to the live one and looked like a duplicate. 49 rows carrying
 * status='duplicate' were leaking into the page the same way.
 *
 * Asserted on the source rather than by rendering: the page is a client
 * component behind <Suspense> that reads useSearchParams and builds the query
 * inside a useCallback, so driving it through react-testing-library would test
 * the harness more than the contract. What must not regress is that the listing
 * query constrains `status`.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// vitest runs this suite under jsdom, where import.meta.url is not a file: URL —
// resolve from the package root (vitest's cwd) instead.
const src = readFileSync(resolve(process.cwd(), "app/admin/review/page.tsx"), "utf8");

describe("/admin/review status filtering", () => {
  it("constrains status in the listing query", () => {
    // Any of these forms is fine; what matters is that dead rows are excluded.
    expect(src).toMatch(/\.(eq|in|neq)\(\s*"status"/);
  });

  it("restricts to active rows, which excludes cancelled and duplicate alike", () => {
    // An allow-list (status = 'active') rather than a deny-list, so a future
    // status value can't silently start leaking into the page the way
    // `cancelled` and `duplicate` did.
    expect(src).toMatch(/\.eq\(\s*"status",\s*"active"\s*\)/);
  });

  it("still filters on review_status so the tab chips keep working", () => {
    expect(src).toMatch(/\.not\(\s*"review_status",\s*"is",\s*null\s*\)/);
    expect(src).toMatch(/\.eq\(\s*"review_status",\s*filter\s*\)/);
  });
});
