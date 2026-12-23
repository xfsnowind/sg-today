import React, { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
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

/** renderToString with no path (the build), then hydrateRoot under `path` (the visit). */
async function buildThenVisit(path: string) {
  const element = React.createElement(NotFound);
  const container = document.createElement("div");
  container.innerHTML = renderToString(element);
  document.body.appendChild(container);

  window.history.replaceState(null, "", path);
  const onRecoverableError = vi.fn();
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await act(async () => {
      hydrateRoot(container, element, { onRecoverableError });
    });
  } finally {
    consoleError.mockRestore();
  }
  return { ui: within(container), onRecoverableError, consoleError };
}

describe("#355: the 404 page a path that matches no route gets", () => {
  it("carries the site nav and a link home", async () => {
    const { ui, onRecoverableError, consoleError } = await buildThenVisit("/no-such-page");
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    expect(ui.getByRole("navigation")).toBeInTheDocument();
    expect(ui.getByText("Page not found")).toBeInTheDocument();
    expect(ui.getByRole("link", { name: "Back to SG Today" })).toHaveAttribute("href", "/");
  });

  it("follows the path's locale on /zh, without a hydration mismatch", async () => {
    const { ui, onRecoverableError, consoleError } = await buildThenVisit("/zh/no-such-page");
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    expect(ui.getByText("页面未找到")).toBeInTheDocument();
    expect(ui.getByRole("link", { name: "返回 SG Today" })).toHaveAttribute("href", "/zh");
    expect(document.documentElement.lang).toBe("zh-Hans-SG");
  });
});
