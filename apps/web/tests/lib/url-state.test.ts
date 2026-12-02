import { describe, it, expect, beforeEach } from "vitest";
import { replaceSearchParams } from "@/lib/url-state";

// Filter state on the prerendered pages lives in the querystring only. It is
// written with the native History API, not router.replace(): on a prerendered
// page the router re-fetches the static RSC payload, and Next 15.5's router
// intermittently never committed the URL (production build, 2026-12-02).

const here = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

describe("replaceSearchParams", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/exhibitions");
  });

  it("sets a param on the current path", () => {
    replaceSearchParams({ filter: "open" });
    expect(here()).toBe("/exhibitions?filter=open");
  });

  it("keeps the locale prefix of the page it is on", () => {
    window.history.replaceState(null, "", "/zh/concerts");
    replaceSearchParams({ filter: "has-tickets" });
    expect(here()).toBe("/zh/concerts?filter=has-tickets");
  });

  it("merges into the LIVE URL, keeping params another writer just set", () => {
    window.history.replaceState(null, "", "/exhibitions?search=zoo");
    replaceSearchParams({ from: "2026-12-12", to: "2026-12-17" });
    expect(here()).toBe("/exhibitions?search=zoo&from=2026-12-12&to=2026-12-17");
  });

  it("deletes params given null, undefined or an empty string", () => {
    window.history.replaceState(null, "", "/exhibitions?filter=open&from=2026-12-12&to=2026-12-17");
    replaceSearchParams({ filter: null, from: undefined, to: "" });
    expect(here()).toBe("/exhibitions");
  });

  it("keeps the hash", () => {
    window.history.replaceState(null, "", "/concerts#stadium");
    replaceSearchParams({ filter: "opening-soon" });
    expect(here()).toBe("/concerts?filter=opening-soon#stadium");
  });

  it("replaces the history entry instead of adding one", () => {
    const before = window.history.length;
    replaceSearchParams({ filter: "open" });
    replaceSearchParams({ filter: "free" });
    expect(window.history.length).toBe(before);
  });
});
