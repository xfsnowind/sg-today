import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// #356: app/[locale]/not-found.tsx is the boundary notFound() renders inside
// the [locale] layout (an unknown cell, /zh/events/bogus). It called
// getTranslations("common") without a locale, and a prerendered page has no
// request to resolve one from, so the copy fell back to English under Chinese
// chrome. Every server call on a prerendered page names its locale
// (app/[locale]/layout.tsx), which this one cannot: not-found.tsx gets no
// params. So the copy comes from the layout's client provider instead.
vi.mock("next-intl", () => import("../helpers/intl").then((m) => m.nextIntl("zh")));
vi.mock("next-intl/server", () => import("../helpers/intl").then((m) => m.nextIntlServer()));
vi.mock("@/i18n/navigation", async () => {
  const { useLocale } = await import("next-intl");
  return {
    // The client Link's behaviour: prefix the provider's locale unless told.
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

import NotFound from "@/app/[locale]/not-found";
import Loading from "@/app/[locale]/loading";

async function renderPage(Page: () => unknown) {
  const el = Page();
  render((el instanceof Promise ? await el : el) as React.ReactElement);
}

describe("#356: the not-found page on a /zh path", () => {
  it("names its locale, so the copy is Chinese and the link home is /zh", async () => {
    await expect(renderPage(NotFound)).resolves.toBeUndefined();
    expect(screen.getByText("页面未找到")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "返回 SG Today" })).toHaveAttribute("href", "/zh");
  });
});

// Same cause: the loading fallback a slow navigation inside /zh shows was
// prerendered as "Loading events..." into every /zh page's payload.
describe("#356: the loading fallback on a /zh path", () => {
  it("names its locale, so the copy is Chinese", async () => {
    await expect(renderPage(Loading)).resolves.toBeUndefined();
    expect(screen.getByText("正在加载活动...")).toBeInTheDocument();
  });
});
