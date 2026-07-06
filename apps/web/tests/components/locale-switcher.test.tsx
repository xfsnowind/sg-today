import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";

const replace = vi.fn();
const usePathnameMock = vi.fn(() => "/about");

vi.mock("@/i18n/navigation", () => ({
  usePathname: () => usePathnameMock(),
  useRouter: () => ({ replace }),
}));

import { LocaleSwitcher } from "@/components/locale-switcher";

const messages = { nav: { switchToZh: "中", switchToEn: "EN" } };

describe("<LocaleSwitcher />", () => {
  beforeEach(() => {
    replace.mockReset();
    document.cookie = "sg-locale=; path=/; max-age=0";
  });

  it("shows '中' when current locale is en and switches to zh on click", async () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <LocaleSwitcher variant="nav" />
      </NextIntlClientProvider>,
    );
    const btn = screen.getByRole("button", { name: /switch to chinese|chinese|中/i });
    expect(btn).toHaveTextContent("中");
    await userEvent.click(btn);
    expect(replace).toHaveBeenCalledWith("/about", { locale: "zh", scroll: false });
    expect(document.cookie).toMatch(/sg-locale=zh/);
  });

  it("shows 'EN' when current locale is zh and switches to en on click", async () => {
    render(
      <NextIntlClientProvider locale="zh" messages={messages}>
        <LocaleSwitcher variant="footer" />
      </NextIntlClientProvider>,
    );
    const btn = screen.getByRole("button", { name: /switch to english|english|EN/i });
    expect(btn).toHaveTextContent("EN");
    await userEvent.click(btn);
    expect(replace).toHaveBeenCalledWith("/about", { locale: "en", scroll: false });
    expect(document.cookie).toMatch(/sg-locale=en/);
  });

  it("keeps the current query string when switching locale", async () => {
    // Filters live in the URL (?from/?to/?category/?search) — switching
    // language must not reset them.
    window.history.replaceState({}, "", "/about?from=2026-07-11&to=2026-07-12&category=music");
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <LocaleSwitcher variant="nav" />
      </NextIntlClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: /switch to chinese/i }));
    expect(replace).toHaveBeenCalledWith("/about?from=2026-07-11&to=2026-07-12&category=music", {
      locale: "zh",
      scroll: false,
    });
    window.history.replaceState({}, "", "/");
  });
});
