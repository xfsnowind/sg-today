import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// #352: both components are server components rendered into prerendered
// pages, so the locale reaches them only as a prop. Their links must carry it.
vi.mock("next-intl/server", () => import("../helpers/intl").then((m) => m.nextIntlServer()));

import { RelatedLinks } from "@/components/related-links";
import { BrowseAllNav } from "@/components/browse-all-nav";

const hrefs = () => screen.getAllByRole("link").map((a) => a.getAttribute("href") ?? "");

describe("#352: cell links on /zh pages keep the /zh prefix", () => {
  it("on English pages the links have no prefix", async () => {
    render(await BrowseAllNav({ locale: "en" }));
    expect(hrefs()).toContain("/events/today");
    expect(hrefs().filter((h) => h.startsWith("/zh"))).toEqual([]);
  });

  it("RelatedLinks on /zh/events/weekend/food", async () => {
    render(await RelatedLinks({ date: "weekend", category: "food", locale: "zh" }));
    const all = hrefs();
    expect(all).toContain("/zh/events/weekend/music");
    expect(all).toContain("/zh/events/today/food");
    expect(all.filter((h) => !h.startsWith("/zh/"))).toEqual([]);
  });

  it("BrowseAllNav on a /zh page", async () => {
    render(await BrowseAllNav({ locale: "zh" }));
    const all = hrefs();
    expect(all).toHaveLength(11);
    expect(all).toContain("/zh/events/today");
    expect(all.filter((h) => !h.startsWith("/zh/"))).toEqual([]);
  });
});
