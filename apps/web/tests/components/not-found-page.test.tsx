import React, { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { prerenderToNodeStream } from "react-dom/static";
import { within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// #355: a path that matches no route gets Next's built-in 404 page — no nav,
// no way back to the site, English on /zh. The fix is app/not-found.tsx, and
// production serves it as ONE prerendered artifact for every unknown path in
// both locales (the Vercel routes manifest sends every unmatched src to
// "/404" → 404.html), so the page cannot know the locale at build time: it
// reads the visitor's path on the render AFTER the one that hydrates the
// build's English HTML, the #241 rule for anything a prerendered page learns
// from the URL (lib/url-state.ts).

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

// The client <Link> of @/i18n/navigation prefixes the provider's locale
// (#353). createNavigation() needs the whole next/navigation surface, which
// the mock above does not carry, so stand in for its behaviour.
vi.mock("@/i18n/navigation", async () => {
  const { useLocale } = await import("next-intl");
  return {
    usePathname: () => window.location.pathname.replace(/^\/zh(\/|$)/, "/"),
    useRouter: () => ({ replace: vi.fn() }),
    Link: ({
      children,
      href,
      locale,
      ...rest
    }: {
      children: React.ReactNode;
      href: string;
      locale?: string;
    }) => {
      const l = locale ?? useLocale();
      return (
        <a href={l === "en" ? href : href === "/" ? `/${l}` : `/${l}${href}`} {...rest}>
          {children}
        </a>
      );
    },
  };
});

import NotFound from "@/app/not-found";

afterEach(() => {
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
});

// A client component reaches React through the payload as a lazy reference, and
// a lazy of a lazy is an error (#306), so render it as one.
function payloadElement({ type, props }: React.ReactElement) {
  return React.createElement(
    React.lazy(async () => ({ default: type as React.ComponentType })),
    props as object,
  );
}

/**
 * Prerender with no path (the build), then hydrateRoot under `path` (the
 * visit). `errors` is everything React and next-intl reported in either: a
 * hydration mismatch, or a message this page has no copy for. React also warns
 * that two renderers share a context: the build and the visit are one process
 * here, so that one is dropped.
 */
async function buildThenVisit(
  path: string,
  visited: () => Promise<React.ReactElement> = async () => NotFound(),
) {
  const errors: string[] = [];
  const consoleError = vi
    .spyOn(console, "error")
    .mockImplementation((...args) => void errors.push(args.map(String).join(" ")));
  try {
    const { prelude } = await prerenderToNodeStream(payloadElement(NotFound()));
    let html = "";
    for await (const chunk of prelude) html += chunk;
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);

    window.history.replaceState(null, "", path);
    const element = payloadElement(await visited());
    await act(async () => {
      hydrateRoot(container, element, {
        onRecoverableError: (error) => void errors.push(String(error)),
        onUncaughtError: (error) => void errors.push(String(error)),
      });
    });
    return {
      ui: within(container),
      errors: errors.filter((e) => !e.startsWith("Detected multiple renderers")),
    };
  } finally {
    consoleError.mockRestore();
  }
}

describe("#355: the 404 page a path that matches no route gets", () => {
  it("carries the site nav and a link home", async () => {
    const { ui, errors } = await buildThenVisit("/no-such-page");
    expect(errors).toEqual([]);
    expect(ui.getByRole("navigation")).toBeInTheDocument();
    expect(ui.getByText("Page not found")).toBeInTheDocument();
    expect(ui.getByRole("link", { name: "Back to SG Today" })).toHaveAttribute("href", "/");
  });

  it("follows the path's locale on /zh, without a hydration mismatch", async () => {
    const { ui, errors } = await buildThenVisit("/zh/no-such-page");
    expect(errors).toEqual([]);
    expect(ui.getByText("页面未找到")).toBeInTheDocument();
    expect(ui.getByRole("link", { name: "返回 SG Today" })).toHaveAttribute("href", "/zh");
    expect(document.documentElement.lang).toBe("zh-Hans-SG");
  });

  // <Nav> rendered nothing under /admin, but the HTML every unknown path gets
  // was built with it, so /admin/typo showed the nav, threw #418 and dropped it.
  it("keeps the nav on an unknown /admin path, without a hydration mismatch", async () => {
    const { ui, errors } = await buildThenVisit("/admin/typo");
    expect(errors).toEqual([]);
    expect(ui.getByRole("navigation")).toBeInTheDocument();
    expect(ui.getByRole("link", { name: "Back to SG Today" })).toHaveAttribute("href", "/");
  });

  // The visit loads the page's script on its own (a deploy that removed the old
  // chunk, a dropped request). An error there replaced the whole 404 page with
  // global-error's "Something went wrong", without the nav or any link.
  it("keeps the nav and the link home when its script does not load", async () => {
    vi.resetModules();
    vi.doMock("@/components/not-found-page", () => {
      throw new Error("ChunkLoadError");
    });
    try {
      const { ui, errors } = await buildThenVisit("/no-such-page", async () =>
        (await import("@/app/not-found")).default(),
      );
      expect(errors).toEqual([]);
      expect(ui.getByRole("navigation")).toBeInTheDocument();
      expect(ui.getByRole("link", { name: "Back to SG Today" })).toHaveAttribute("href", "/");
    } finally {
      vi.doUnmock("@/components/not-found-page");
    }
  });

  // Next serialises this element into the payload of EVERY page, as the root
  // layout's not-found boundary. Both message files as a prop put 22 KB on each
  // page's HTML and again on each .rsc (6-8 KB gzipped, PR #472).
  it("gives the payload of every other page nothing to carry", () => {
    expect(NotFound().props).toEqual({});
  });
});
