import type React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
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

import { trackEvent } from "@sg-today/analytics";
import { SearchBar } from "@/components/search-bar";

// SearchBar lives in the nav of the [locale] layout. Where a search lands
// depends on the page:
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

describe("the / shortcut", () => {
  it.each([
    [639, "mobile"],
    [640, "desktop"],
  ])("at %ipx reports %s", (width, device) => {
    const original = window.innerWidth;
    window.innerWidth = width;
    try {
      render(<SearchBar />);
      fireEvent.keyDown(document.body, { key: "/" });
    } finally {
      window.innerWidth = original;
    }
    expect(trackEvent).toHaveBeenLastCalledWith("search_shortcut", { device });
    // On a phone the shortcut opens the full-width box too.
    expect(screen.getAllByRole("searchbox")).toHaveLength(device === "mobile" ? 2 : 1);
  });
});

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

  it("waits for a pause of 300 ms, counted from the last key", async () => {
    mockPathname = "/";
    render(<SearchBar />);
    const input = screen.getByRole("searchbox", { name: /search events/i });
    for (const typed of ["jaz", "jazz"]) {
      fireEvent.change(input, { target: { value: typed } });
      await act(async () => void (await vi.advanceTimersByTimeAsync(299)));
    }
    expect(historySpy).not.toHaveBeenCalled();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    expect(historySpy.mock.calls).toEqual([[null, "", "/?search=jazz"]]);
  });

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

// The 404 page for an unknown path brings its own nav (<NotFoundPage>), so the
// search that leaves it unmounts the box being typed in and mounts the home
// page's. The visitor must not notice (#494).
describe("<SearchBar> on a page with its own nav, when the search leaves it", () => {
  const box = () => screen.getAllByRole<HTMLInputElement>("searchbox", { name: /search events/i });
  const search = () => new URLSearchParams(window.location.search).get("search");

  function type(input: HTMLInputElement, value: string, caret = value.length) {
    act(() => input.focus());
    fireEvent.change(input, { target: { value } });
    input.setSelectionRange(caret, caret);
  }
  const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(350)));

  /** What the router does with `replace("/?search=…")`: another tree, another nav. */
  function arriveHome(rerender: (ui: React.ReactElement) => void, term: string) {
    mockPathname = "/";
    mockSearchParams.set("search", term);
    window.history.replaceState(null, "", `/?search=${encodeURIComponent(term)}`);
    rerender(<SearchBar key="home" />);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    replace.mockClear();
    mockPathname = "/no-such-page";
    window.history.replaceState(null, "", "/no-such-page");
    for (const key of Array.from(mockSearchParams.keys())) mockSearchParams.delete(key);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the focus and the caret, and searches what was typed meanwhile", async () => {
    const { rerender } = render(<SearchBar key="404" leavesWithPage />);
    type(box()[0], "jaz");
    await settle();
    expect(replace).toHaveBeenCalledWith("/?search=jaz", { scroll: false });

    type(box()[0], "jazz con", 4); // typed while the home page was loading
    arriveHome(rerender, "jaz");

    expect(box()[0]).toHaveFocus();
    expect(box()[0]).toHaveValue("jazz con");
    expect(box()[0].selectionStart).toBe(4);
    await settle();
    expect(search()).toBe("jazz con");
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it("keeps the mobile search panel open", async () => {
    const { rerender } = render(<SearchBar key="404" leavesWithPage />);
    fireEvent.click(screen.getByRole("button", { name: "Open search" }));
    type(box()[1], "jazz");
    await settle();
    arriveHome(rerender, "jazz");
    expect(box()).toHaveLength(2);
    expect(box()[1]).toHaveFocus();
    expect(box()[1]).toHaveValue("jazz");
  });

  it("leaves the focus alone when the visitor had already left the box", async () => {
    const { rerender } = render(<SearchBar key="404" leavesWithPage />);
    type(box()[0], "jazz");
    await settle();
    act(() => box()[0].blur());
    arriveHome(rerender, "jazz");
    expect(document.body).toHaveFocus();
    expect(box()[0]).toHaveValue("jazz");
  });

  it("does not carry anything over when the box goes away for another reason", async () => {
    const { rerender } = render(<SearchBar key="404" leavesWithPage />);
    type(box()[0], "jazz");
    arriveHome(rerender, ""); // the visitor went home before the search ran
    expect(document.body).toHaveFocus();
    expect(box()[0]).toHaveValue("");
  });

  it("does not leave the page in the middle of an IME composition", async () => {
    render(<SearchBar leavesWithPage />);
    type(box()[0], "音乐");
    fireEvent.compositionStart(box()[0]);
    await settle();
    expect(replace).not.toHaveBeenCalled();

    fireEvent.change(box()[0], { target: { value: "音乐节" } });
    fireEvent.compositionEnd(box()[0]);
    await settle();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(`/?search=${encodeURIComponent("音乐节")}`, {
      scroll: false,
    });
  });

  // The nav of every other page survives the jump, and an Android keyboard
  // composes each word, so waiting there would hold a search back for nothing.
  it("does leave a page whose nav stays, in the middle of a composition", async () => {
    mockPathname = "/about";
    render(<SearchBar />);
    type(box()[0], "jazz ");
    fireEvent.compositionStart(box()[0]);
    await settle();
    expect(replace).toHaveBeenCalledWith("/?search=jazz", { scroll: false });
  });

  it("hands nothing over from a box that stayed", async () => {
    mockPathname = "/about";
    const { rerender } = render(<SearchBar key="en" />);
    type(box()[0], "jazz");
    await settle();
    type(box()[0], "jazz club");
    arriveHome(rerender, "jazz"); // e.g. the locale was switched afterwards
    expect(document.body).toHaveFocus();
    expect(box()[0]).toHaveValue("jazz");
  });
});

// The box is in the prerendered HTML, so it takes letters before React runs (#880).
describe("<SearchBar> with letters typed before the page is live", () => {
  const box = () => screen.getByRole<HTMLInputElement>("searchbox", { name: /search events/i });
  const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(350)));
  let leave = () => {};

  /** Opens `address` as the build rendered it, types into that HTML, then lets React take over. */
  async function open(address: string, typed: string) {
    const url = new URL(address, "http://localhost");
    mockPathname = url.pathname;
    const root = document.body.appendChild(document.createElement("div"));
    root.innerHTML = renderToString(<SearchBar />);
    window.history.replaceState(null, "", address);
    url.searchParams.forEach((value, key) => mockSearchParams.set(key, value));
    box().value = typed;

    const onRecoverableError = vi.fn();
    const react = await act(async () => hydrateRoot(root, <SearchBar />, { onRecoverableError }));
    leave = () => {
      act(() => react.unmount());
      root.remove();
    };
    expect(onRecoverableError).not.toHaveBeenCalled();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    replace.mockClear();
    vi.mocked(trackEvent).mockClear();
    for (const key of Array.from(mockSearchParams.keys())) mockSearchParams.delete(key);
  });
  afterEach(() => {
    leave();
    vi.useRealTimers();
  });

  it("keeps them and searches for them", async () => {
    await open("/?category=tech", "jazz");
    expect(box()).toHaveValue("jazz");
    await settle();
    expect(window.location.search).toBe("?category=tech&search=jazz");
    expect(vi.mocked(trackEvent).mock.calls).toEqual([["search", { search_term: "jazz" }]]);
  });

  it("opens the results from a page that has none", async () => {
    await open("/zh/about", "jazz");
    await settle();
    expect(replace.mock.calls).toEqual([["/zh?search=jazz", { scroll: false }]]);
  });

  it("puts them before the search in the address, which the HTML did not show", async () => {
    await open("/?search=rock", "jazz");
    expect(box()).toHaveValue("jazz");
    await settle();
    expect(window.location.search).toBe("?search=jazz");
    expect(box()).toHaveValue("jazz");
  });

  it("goes on with what is typed after that, as one search", async () => {
    await open("/", "ja");
    fireEvent.change(box(), { target: { value: `${box().value}zz` } });
    await settle();
    expect(window.location.search).toBe("?search=jazz");
    expect(vi.mocked(trackEvent).mock.calls).toEqual([["search", { search_term: "jazz" }]]);
  });

  // A browser puts the text back into the box when the visitor reloads the page.
  it.each([
    ["nothing", ""],
    ["the search of the address", "rock"],
  ])("shows the search of the address and starts none when the box has %s", async (_, text) => {
    await open("/?search=rock", text);
    await settle();
    expect(box()).toHaveValue("rock");
    expect(window.location.search).toBe("?search=rock");
    expect(trackEvent).not.toHaveBeenCalled();
  });
});
