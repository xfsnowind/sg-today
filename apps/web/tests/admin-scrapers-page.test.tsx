import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import AdminScrapersPage from "@/app/admin/scrapers/page";

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    auth: {
      getUser: () => Promise.resolve({ data: { user: { id: "test" } } }),
      signOut: () => Promise.resolve({ error: null }),
    },
  }),
}));

describe("/admin/scrapers page", () => {
  it("renders the page heading", () => {
    render(<AdminScrapersPage />);
    expect(
      screen.getByRole("heading", {
        name: /scraper schedule|scraping frequency|scrapers/i,
        level: 1,
      }),
    ).toBeInTheDocument();
  });

  it("lists all 14 active sources", () => {
    render(<AdminScrapersPage />);
    const text = document.body.textContent ?? "";
    for (const source of [
      "eventbrite",
      "sistic",
      "onepa",
      "visitsg",
      "gbtb",
      "natgallery",
      "sentosa",
      "nparks",
      "sportshub",
      "esplanade",
      "nlb",
      "mandai",
      "activesg",
      "meetup",
    ]) {
      expect(text).toContain(source);
    }
  });

  it("shows fast cadence label and slow cadence label", () => {
    render(<AdminScrapersPage />);
    const inputs = Array.from(
      document.querySelectorAll<HTMLInputElement>("input[data-testid='frequency-input']"),
    );
    const values = inputs.map((i) => i.value).join(" | ");
    expect(values).toMatch(/daily at 02:00/i);
    expect(values).toMatch(/daily at 04:00/i);
  });

  it("shows the disabled reddit source with its reason", () => {
    render(<AdminScrapersPage />);
    const text = document.body.textContent ?? "";
    expect(text.toLowerCase()).toContain("reddit");
    expect(text).toMatch(/disabled|low content quality/i);
  });

  it("renders frequency values in read-only inputs", () => {
    render(<AdminScrapersPage />);
    const inputs = document.querySelectorAll<HTMLInputElement>(
      "input[data-testid='frequency-input']",
    );
    expect(inputs.length).toBeGreaterThan(0);
    for (const input of inputs) {
      expect(input.readOnly).toBe(true);
    }
  });

  it("displays a notice that frequencies are currently read-only", () => {
    render(<AdminScrapersPage />);
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/read[- ]only/i);
  });
});
