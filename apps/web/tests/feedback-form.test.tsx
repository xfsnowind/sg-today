import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: (ns: string) => (key: string, params?: Record<string, unknown>) =>
    ns === "feedback.form" && key === "fileTooLarge"
      ? `fileTooLarge:${params?.name}:${params?.maxMb}`
      : key,
}));
vi.mock("@sg-today/analytics", () => ({ trackEvent: vi.fn() }));

import { FeedbackForm } from "@/app/[locale]/feedback/feedback-form";

function fileOfMb(name: string, mb: number): File {
  const f = new File(["x"], name, { type: "application/pdf" });
  Object.defineProperty(f, "size", { value: mb * 1024 * 1024 });
  return f;
}

function pick(container: HTMLElement, files: File[]) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files } });
}

describe("<FeedbackForm> attachment size limit", () => {
  it("tells the user an 11 MB file was skipped", () => {
    const { container } = render(<FeedbackForm />);
    pick(container, [fileOfMb("big.pdf", 11)]);
    expect(screen.queryByText("big.pdf")).not.toBeInTheDocument();
    expect(screen.getByText("fileTooLarge:big.pdf:10")).toBeInTheDocument();
  });

  it("keeps the message when a good file arrives in the same pick", () => {
    const { container } = render(<FeedbackForm />);
    pick(container, [fileOfMb("big.pdf", 11), fileOfMb("ok.pdf", 1)]);
    expect(screen.getByText("ok.pdf")).toBeInTheDocument();
    expect(screen.getByText("fileTooLarge:big.pdf:10")).toBeInTheDocument();
  });

  it("names every oversized file in one pick", () => {
    const { container } = render(<FeedbackForm />);
    pick(container, [fileOfMb("a.pdf", 12), fileOfMb("b.pdf", 15), fileOfMb("c.pdf", 1)]);
    expect(screen.getByText("c.pdf")).toBeInTheDocument();
    expect(screen.getByText("fileTooLarge:a.pdf, b.pdf:10")).toBeInTheDocument();
  });

  it("clears the message once a later pick is all within the limit", () => {
    const { container } = render(<FeedbackForm />);
    pick(container, [fileOfMb("big.pdf", 11)]);
    pick(container, [fileOfMb("ok.pdf", 1)]);
    expect(screen.getByText("ok.pdf")).toBeInTheDocument();
    expect(screen.queryByText("fileTooLarge:big.pdf:10")).not.toBeInTheDocument();
  });
});
