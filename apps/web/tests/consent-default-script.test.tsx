/**
 * The script in the root layout's <head> decides, before gtag loads, whether
 * GA4 may store anything. It reads the region cookie the middleware sets and
 * the flag the cookie notice leaves, so all three must use the same names.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/app/fonts", () => ({ fontVariables: "" }));
vi.mock("@/app/globals.css", () => ({}));

import RootLayout from "@/app/layout";

/** Runs the page's inline script and returns the consent default it announced. */
function announcedStorage(): unknown {
  const html = renderToStaticMarkup(<RootLayout>{null}</RootLayout>);
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
  new Function(script)();
  const [command, action, consent] = (window as unknown as { dataLayer: IArguments[] })
    .dataLayer[0] as unknown as [string, string, Record<string, unknown>];
  expect([command, action]).toEqual(["consent", "default"]);
  return consent.analytics_storage;
}

const setRegion = (value: string) => {
  document.cookie = `sg-consent-default=${value}; path=/`;
};

describe("consent default in the root layout", () => {
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_GA4_MEASUREMENT_ID", "G-TEST000001"));
  afterEach(() => {
    vi.unstubAllEnvs();
    localStorage.clear();
    document.cookie = "sg-consent-default=; path=/; max-age=0";
    delete (window as unknown as { dataLayer?: unknown }).dataLayer;
  });

  it("denies storage in a region that needs consent first", () => {
    setRegion("denied");
    expect(announcedStorage()).toBe("denied");
  });

  it("grants it there once the visitor has dismissed the notice", () => {
    setRegion("denied");
    localStorage.setItem("sg-today-cookie-notice", "dismissed");
    expect(announcedStorage()).toBe("granted");
  });

  it("grants it everywhere else", () => {
    setRegion("granted");
    expect(announcedStorage()).toBe("granted");
  });
});
