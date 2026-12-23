import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/zh/contact",
  useRouter: () => ({ replace: vi.fn() }),
  Link: ({
    children,
    href,
    ...rest
  }: { children: React.ReactNode; href: string } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// The real Chinese catalogue: contact-form.test.tsx renders English only, so
// a zh catalogue missing errorBody (#354) passed it.
vi.mock("next-intl", () => import("./helpers/intl").then((m) => m.nextIntl("zh")));

import { ContactForm } from "@/app/[locale]/contact/contact-form";

const originalFetch = global.fetch;

beforeEach(() => {
  global.fetch = vi.fn().mockResolvedValue({
    ok: false,
    json: async () => ({ error: "Service down" }),
  });
});

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("ContactForm in Chinese", () => {
  it("shows the Chinese sentence when the server returns non-OK", async () => {
    render(<ContactForm />);
    fireEvent.change(screen.getByLabelText(/^电子邮件/), { target: { value: "u@example.com" } });
    fireEvent.change(screen.getByLabelText(/^留言/), { target: { value: "你好" } });
    fireEvent.click(screen.getByRole("button", { name: "发送消息" }));

    await waitFor(() =>
      expect(
        screen.getByText("消息未能发送。请重试，或发送邮件至 ops@sgtoday.sg。"),
      ).toBeInTheDocument(),
    );
  });
});
