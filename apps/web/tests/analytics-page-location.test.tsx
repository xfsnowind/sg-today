/**
 * The search box keeps what the visitor typed in the page URL as `?search=`,
 * so a page URL sent to GA4 carries the search too. It must reach GA4 with the
 * search redacted the way `search_term` is (#358), while the address bar keeps
 * what the visitor typed (#359).
 *
 * These go through the real AnalyticsInit, HomeClient, `trackEvent`,
 * `trackPageView` and GA4 provider. Only `window.gtag`, the gtag.js queue, is
 * replaced by a recorder; `fetch` fails and `getEvents` never answers, so
 * nothing leaves the process.
 */
import React, { Suspense, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const PII = "jane.doe@example.com 91234567";
const QS = `search=${encodeURIComponent(PII)}`;

const nav = vi.hoisted(() => ({ pathname: "/about", params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => nav.params,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={String(href)}>{children}</a>
  ),
}));
vi.mock("next-intl", () => import("./helpers/intl").then((m) => m.nextIntl("en")));
vi.mock("@sg-today/supabase-client", () => ({ getEvents: () => new Promise(() => {}) }));
vi.mock("@/components/footer", () => ({ Footer: () => null }));
vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:9");
vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key-not-real");

import { createGA4Provider, setProvider, trackEvent, trackPageView } from "@sg-today/analytics";
import { AnalyticsInit } from "@/components/analytics-init";
import HomeClient from "@/app/[locale]/home-client";
import { RenderClockProvider } from "@/lib/render-clock";

let gtag: ReturnType<typeof vi.fn>;
beforeEach(() => {
  gtag = vi.fn();
  window.gtag = gtag;
  setProvider(createGA4Provider());
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("offline");
    }),
  );
});
afterEach(() => {
  delete window.gtag;
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
  nav.params = new URLSearchParams();
});

/** The parameters of every `name` event gtag was handed. */
const sent = (name: string) =>
  gtag.mock.calls
    .filter(([command, sentName]) => command === "event" && sentName === name)
    .map(([, , params]) => params as Record<string, unknown>);

/** A URL as its address and its query, decoded, in order. */
const parts = (url: unknown) => {
  const u = new URL(String(url));
  return [u.origin + u.pathname, [...u.searchParams]];
};

const typedSearch = () => new URLSearchParams(window.location.search).get("search");

describe("a page URL sent to GA4 while its search holds personal data", () => {
  it("is redacted in the page view after a search from another page", () => {
    window.history.replaceState(null, "", "/about");
    nav.pathname = "/about";
    const { rerender } = render(<AnalyticsInit />);
    // The nav SearchBar sends the visitor to the home page with ?search=.
    window.history.replaceState(null, "", `/?${QS}`);
    nav.pathname = "/";
    rerender(<AnalyticsInit />);

    const views = sent("page_view");
    expect(views).toHaveLength(1);
    expect(parts(views[0].page_location)).toEqual([
      "http://localhost:3000/",
      [["search", "[redacted] [redacted]"]],
    ]);
    expect(typedSearch()).toBe(PII);
  });

  it("is redacted in filter_view after a category click on a search", async () => {
    window.history.replaceState(null, "", `/?${QS}`);
    nav.pathname = "/";
    nav.params = new URLSearchParams(QS);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <RenderClockProvider renderedAt={Date.now()}>
          <Suspense fallback={null}>
            <HomeClient initialEvents={[]} initialCount={0} />
          </Suspense>
        </RenderClockProvider>,
      );
    });
    await act(async () => {
      fireEvent.click(screen.getAllByRole("tab", { name: /Tech/ })[0]);
    });
    act(() => root.unmount());
    container.remove();

    const views = sent("filter_view");
    expect(views).toHaveLength(1);
    expect(parts(views[0].page_location)).toEqual([
      "http://localhost:3000/",
      [
        ["category", "tech"],
        ["search", "[redacted] [redacted]"],
      ],
    ]);
    expect(views[0]).toMatchObject({ filter_date: "today", filter_category: "tech" });
    expect(typedSearch()).toBe(PII);
  });

  // gtag.js adds the page URL to every event it sends, so an event that names
  // no URL of its own would still carry the search as the visitor typed it.
  it("is named, redacted, on an event that names no URL of its own", () => {
    window.history.replaceState(null, "", `/?date=weekend&${QS}`);
    trackEvent("view_search_results", { search_term: PII, result_count: 3 });

    const [params] = sent("view_search_results");
    expect(params).toHaveProperty("page_location");
    expect(parts(params.page_location)).toEqual([
      "http://localhost:3000/",
      [
        ["date", "weekend"],
        ["search", "[redacted] [redacted]"],
      ],
    ]);
    expect(params).toMatchObject({ search_term: "[redacted] [redacted]", result_count: 3 });
    expect(typedSearch()).toBe(PII);
  });

  it("keeps the path, the other parameters in their order, and the fragment", () => {
    trackPageView(
      "http://localhost:3000/zh/events/weekend?category=music&search=S1234567D&utm_source=fb#top",
    );
    expect(sent("page_view")).toEqual([
      {
        page_location:
          "http://localhost:3000/zh/events/weekend?category=music&search=%5Bredacted%5D&utm_source=fb#top",
      },
    ]);
  });

  it("redacts every search parameter in the URL, not only the first", () => {
    trackPageView("http://localhost:3000/?search=jazz&search=me%40x.io");
    expect(parts(sent("page_view")[0].page_location)).toEqual([
      "http://localhost:3000/",
      [
        ["search", "jazz"],
        ["search", "[redacted]"],
      ],
    ]);
  });
});

describe("a page URL whose search holds no personal data", () => {
  it("is sent exactly as it was", () => {
    const url = "http://localhost:3000/?date=weekend&search=jazz%20under%20%2425";
    trackPageView(url);
    trackEvent("filter_view", { page_location: url, filter_category: "all" });
    expect(sent("page_view")).toEqual([{ page_location: url }]);
    expect(sent("filter_view")).toEqual([{ page_location: url, filter_category: "all" }]);
  });

  it("adds no URL to an event that names none", () => {
    window.history.replaceState(null, "", "/?search=jazz");
    trackEvent("view_search_results", { search_term: "jazz", result_count: 3 });
    trackEvent("page_ready");
    expect(sent("view_search_results")).toEqual([{ search_term: "jazz", result_count: 3 }]);
    expect(sent("page_ready")).toEqual([undefined]);
  });
});
