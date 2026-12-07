import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/contact",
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

// Mock next-intl (ContactForm uses useTranslations)
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: (ns: string) => (key: string) => {
    const flat: Record<string, Record<string, string>> = {
      "contact.form": {
        nameLabel: "Name",
        namePlaceholder: "Optional",
        emailLabel: "Email",
        emailPlaceholder: "you@example.com",
        categoryLabel: "Issue type",
        messageLabel: "Message",
        messagePlaceholder:
          "Describe your issue or request. For takedown requests, please include the URL or event title in question.",
        submit: "Send message",
        submitting: "Sending…",
        successEmoji: "✉️",
        successTitle: "Thanks — we got it.",
        successBody:
          "Every message is read. Takedown and data-source requests get a reply within 48 hours; general notes within a week.",
        successBackLink: "← Back to SG Today",
        errorBody: "Something didn't go through. Try again or email ops@sgtoday.sg.",
      },
      "contact.categories": {
        general: "General feedback or suggestion",
        bug: "Bug report",
        "data-source": "Data source / takedown request (cease-and-desist)",
        partnership: "Partnership or data licensing inquiry",
        press: "Press inquiry",
        other: "Other",
      },
    };
    return flat[ns]?.[key] ?? key;
  },
}));

import { ContactForm } from "@/app/[locale]/contact/contact-form";

const originalFetch = global.fetch;

beforeEach(() => {
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ ok: true }),
  });
});

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("ContactForm", () => {
  it("renders a category dropdown that includes 'Data source / takedown'", () => {
    render(<ContactForm />);
    const select = screen.getByLabelText(/issue type|category/i) as HTMLSelectElement;
    expect(select).toBeInTheDocument();
    const options = Array.from(select.options).map((o) => o.value);
    expect(options).toContain("data-source");
  });

  // /contact is prerendered (2026-12-07), so the server cannot read
  // ?category=: the form takes it from the URL after mount. It used to arrive
  // as a server prop, which kept /contact per-request SSR — and on the edge
  // runtime Next streams an SSR page's <title> and canonical into <body>,
  // where Google ignores them (Search Console: "Duplicate without
  // user-selected canonical" for all six /contact?category= URLs).
  describe("?category= in the URL", () => {
    afterEach(() => window.history.replaceState(null, "", "/"));

    it("preselects the dropdown when the value is valid", async () => {
      window.history.replaceState(null, "", "/contact?category=data-source");
      render(<ContactForm />);
      const select = screen.getByLabelText(/issue type|category/i) as HTMLSelectElement;
      await waitFor(() => expect(select.value).toBe("data-source"));
    });

    it("falls back to the first option when the value is unknown", async () => {
      window.history.replaceState(null, "", "/contact?category=bogus-xxx");
      render(<ContactForm />);
      const select = screen.getByLabelText(/issue type|category/i) as HTMLSelectElement;
      // Give the mount effect its chance to (wrongly) change it.
      await new Promise((r) => setTimeout(r, 0));
      expect(select.value).toBe("general");
    });

    it("starts on the first option with no query at all", () => {
      window.history.replaceState(null, "", "/contact");
      render(<ContactForm />);
      const select = screen.getByLabelText(/issue type|category/i) as HTMLSelectElement;
      expect(select.value).toBe("general");
    });
  });

  it("requires email and message before submit is enabled", () => {
    render(<ContactForm />);
    const submit = screen.getByRole("button", { name: /send|submit/i }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "user@example.com" } });
    fireEvent.change(screen.getByLabelText(/message/i), { target: { value: "Hello" } });

    expect(submit.disabled).toBe(false);
  });

  it("posts JSON to /api/contact with selected category, email, message", async () => {
    render(<ContactForm />);

    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "u@example.com" } });
    fireEvent.change(screen.getByLabelText(/message/i), {
      target: { value: "Take down X please" },
    });
    fireEvent.change(screen.getByLabelText(/issue type|category/i), {
      target: { value: "data-source" },
    });

    fireEvent.click(screen.getByRole("button", { name: /send|submit/i }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());

    const [url, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("/api/contact");
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      email: "u@example.com",
      message: "Take down X please",
      category: "data-source",
    });
  });

  it("shows a success state after a successful submit", async () => {
    render(<ContactForm />);
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "u@example.com" } });
    fireEvent.change(screen.getByLabelText(/message/i), { target: { value: "Hi" } });
    fireEvent.click(screen.getByRole("button", { name: /send|submit/i }));

    await waitFor(() => expect(screen.getByText(/thank|sent|received/i)).toBeInTheDocument());
  });

  it("shows an error when the server returns non-OK", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: "Service down" }),
    });

    render(<ContactForm />);
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "u@example.com" } });
    fireEvent.change(screen.getByLabelText(/message/i), { target: { value: "Hi" } });
    fireEvent.click(screen.getByRole("button", { name: /send|submit/i }));

    await waitFor(() =>
      expect(
        screen.getByText(/didn['']t go through|service down|error|failed/i),
      ).toBeInTheDocument(),
    );
  });
});
