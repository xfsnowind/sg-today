import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

const replace = vi.fn();
let mockPathname = "/";
const mockSearchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => mockPathname,
  useSearchParams: () => mockSearchParams,
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => {
    const flat: Record<string, string> = {
      placeholder: "Search events...",
      ariaLabel: "Search events",
      clearAriaLabel: "Clear search",
      openAriaLabel: "Open search",
      tapOutsideToClose: "Tap outside to close",
    };
    return flat[key] ?? key;
  },
}));

vi.mock("@sg-today/analytics", () => ({ trackEvent: vi.fn() }));

import { SearchBar } from "@/components/search-bar";

// The self-routing path (no onSearch prop — SearchBar lives in the root
// layout nav). Where a search lands depends on the page:
// - /exhibitions has its own client-side search → stay put, update ?search=
// - everything else routes to the locale-aware home page (the only other
//   results surface) — including keeping the /zh prefix, which the old
//   hardcoded `/` target dropped.
async function typeAndSettle(term: string) {
  const input = screen.getAllByRole("searchbox", { name: /search events/i })[0];
  await act(async () => {
    fireEvent.change(input, { target: { value: term } });
    await vi.advanceTimersByTimeAsync(350); // past the 300ms debounce
  });
}

describe("<SearchBar> self-routing", () => {
  // Same-path querystring updates go through the NATIVE history API (shallow,
  // synchronous — two overlapping router.replace() transitions commit in
  // nondeterministic order on next >=15.5.21 and can erase each other's
  // params); only cross-page navigation still uses router.replace.
  const historySpy = vi.spyOn(window.history, "replaceState");

  beforeEach(() => {
    vi.useFakeTimers();
    replace.mockClear();
    window.history.replaceState(null, "", "/"); // reset jsdom URL
    historySpy.mockClear();
    for (const key of Array.from(mockSearchParams.keys())) mockSearchParams.delete(key);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays on /exhibitions and updates ?search= in place (shallow)", async () => {
    mockPathname = "/exhibitions";
    render(<SearchBar />);
    await typeAndSettle("jazz");
    expect(historySpy).toHaveBeenCalledWith(null, "", "/exhibitions?search=jazz");
    expect(replace).not.toHaveBeenCalled();
  });

  it("stays on /zh/exhibitions for the Chinese locale (shallow)", async () => {
    mockPathname = "/zh/exhibitions";
    render(<SearchBar />);
    await typeAndSettle("jazz");
    expect(historySpy).toHaveBeenCalledWith(null, "", "/zh/exhibitions?search=jazz");
    expect(replace).not.toHaveBeenCalled();
  });

  it("stays on /concerts and updates ?search= in place (shallow)", async () => {
    // /concerts reads ?search= and filters client-side (concerts-client.tsx),
    // so bouncing to the home page throws away the page the user is on AND
    // the filter they had applied.
    mockPathname = "/concerts";
    render(<SearchBar />);
    await typeAndSettle("jazz");
    expect(historySpy).toHaveBeenCalledWith(null, "", "/concerts?search=jazz");
    expect(replace).not.toHaveBeenCalled();
  });

  it("stays on /zh/concerts for the Chinese locale (shallow)", async () => {
    mockPathname = "/zh/concerts";
    render(<SearchBar />);
    await typeAndSettle("jazz");
    expect(historySpy).toHaveBeenCalledWith(null, "", "/zh/concerts?search=jazz");
    expect(replace).not.toHaveBeenCalled();
  });

  it("preserves an active concert filter when searching in place", async () => {
    // The regression that motivated the shared allow-list: searching used to
    // route to "/", dropping ?filter= along with the path.
    mockPathname = "/concerts";
    window.history.replaceState(null, "", "/concerts?filter=on-sale-recent");
    render(<SearchBar />);
    await typeAndSettle("jazz");
    const target = historySpy.mock.calls.at(-1)?.[2] as string;
    expect(target).toContain("/concerts?");
    expect(target).toContain("filter=on-sale-recent");
    expect(target).toContain("search=jazz");
  });

  it("routes other pages to the home page via the router", async () => {
    mockPathname = "/about";
    render(<SearchBar />);
    await typeAndSettle("jazz");
    expect(replace).toHaveBeenCalledWith("/?search=jazz", { scroll: false });
    expect(historySpy).not.toHaveBeenCalled();
  });

  it("keeps the /zh prefix when routing home from a Chinese page", async () => {
    mockPathname = "/zh/about";
    render(<SearchBar />);
    await typeAndSettle("jazz");
    expect(replace).toHaveBeenCalledWith("/zh?search=jazz", { scroll: false });
    expect(historySpy).not.toHaveBeenCalled();
  });

  // Such a path is the 404 page, which filters nothing: the address changed and
  // the page stayed (#472).
  it.each([
    ["/events/concerts", "/?search=jazz"],
    ["/zh/events/today/concerts", "/zh?search=jazz"],
  ])(
    "routes %s, which only ends like a page that filters, to the home page",
    async (path, home) => {
      mockPathname = path;
      render(<SearchBar />);
      await typeAndSettle("jazz");
      expect(replace).toHaveBeenCalledWith(home, { scroll: false });
      expect(historySpy).not.toHaveBeenCalled();
    },
  );

  it("home page updates in place (shallow)", async () => {
    mockPathname = "/";
    render(<SearchBar />);
    await typeAndSettle("jazz");
    expect(historySpy).toHaveBeenCalledWith(null, "", "/?search=jazz");
    expect(replace).not.toHaveBeenCalled();
  });

  it("clearing the search removes the param but keeps the page", async () => {
    mockPathname = "/exhibitions";
    mockSearchParams.set("search", "jazz");
    window.history.replaceState(null, "", "/exhibitions?search=jazz");
    historySpy.mockClear();
    render(<SearchBar />);
    const clearBtn = screen.getAllByRole("button", { name: /clear search/i })[0];
    await act(async () => {
      fireEvent.click(clearBtn);
    });
    expect(historySpy).toHaveBeenCalledWith(null, "", "/exhibitions");
    expect(replace).not.toHaveBeenCalled();
  });

  it("preserves params another writer committed to the URL (freshness)", async () => {
    // Regression: the emit used to rebuild the querystring from the
    // useSearchParams snapshot, which lags a category the home tabs just
    // wrote via history.replaceState — the search emit then erased it.
    mockPathname = "/";
    render(<SearchBar />);
    // Another writer (category tabs) commits AFTER render, BEFORE the emit.
    window.history.replaceState(null, "", "/?category=music");
    historySpy.mockClear();
    await typeAndSettle("jazz");
    expect(historySpy).toHaveBeenCalledWith(null, "", "/?category=music&search=jazz");
    expect(replace).not.toHaveBeenCalled();
  });
});
