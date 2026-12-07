// @vitest-environment node
import { describe, it, expect } from "vitest";
// Next's own matcher (what resolve-routes runs for next.config redirects), so
// the test checks the rules with the semantics production applies, not ours.
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { LEGACY_REDIRECTS } from "@/lib/legacy-redirects";
import { CATEGORIES, DATES } from "@/lib/ssg-constants";

function resolve(pathname: string): string | null {
  for (const r of LEGACY_REDIRECTS) {
    const params = getPathMatch(r.source, { removeUnnamedParams: true, strict: true })(pathname);
    if (params) {
      return r.destination.replace(/:(\w+)/g, (_, k: string) => String(params[k]));
    }
  }
  return null;
}

/**
 * 🚨 Links we published to paths that never existed. Search Console's
 * "Not found (404)" report on 2026-12-07 listed two of them, crawled from
 * Facebook: `/events?utm_source=facebook&utm_medium=page&utm_campaign=weekend-essentials`
 * and `/events/this-week?utm_source=facebook&utm_medium=group&utm_campaign=week-preview`.
 * The 2026-08-07..08-14 Facebook and Threads captions also linked
 * `/events/this-weekend` and `/events/this-weekend/family`. The generators
 * were fixed after 08-14, but the posts are still up and every click on them
 * landed on a 404.
 */
describe("LEGACY_REDIRECTS", () => {
  it.each([
    ["/events", "/"],
    ["/events/this-weekend", "/events/weekend"],
    ["/events/this-weekend/family", "/events/weekend/family"],
    ["/events/this-week", "/events/week"],
    ["/events/this-week/music", "/events/week/music"],
  ])("%s → %s", (from, to) => {
    expect(resolve(from)).toBe(to);
  });

  it("leaves every real route alone", () => {
    for (const date of DATES) {
      expect(resolve(`/events/${date}`)).toBeNull();
      for (const category of CATEGORIES) {
        expect(resolve(`/events/${date}/${category}`)).toBeNull();
      }
    }
    expect(resolve("/")).toBeNull();
    expect(resolve("/zh/events/weekend")).toBeNull();
  });

  it("is permanent, so the 404s leave the index rather than linger as redirects", () => {
    for (const r of LEGACY_REDIRECTS) expect(r.permanent).toBe(true);
  });

  it("only ever points at a prerendered page", () => {
    for (const r of LEGACY_REDIRECTS) {
      const [, , date] = r.destination.split("/");
      if (r.destination === "/") continue;
      expect(DATES as readonly string[]).toContain(date);
    }
  });
});
