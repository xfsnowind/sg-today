import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import AdminScrapersPage from "@/app/admin/scrapers/page";
import { getScraperSchedules } from "@/lib/admin/scraper-schedule";

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    auth: {
      getUser: () => Promise.resolve({ data: { user: { id: "test" } } }),
      signOut: () => Promise.resolve({ error: null }),
    },
  }),
}));

vi.mock("@/lib/admin/scraper-schedule", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/admin/scraper-schedule")>();
  return { ...real, getScraperSchedules: vi.fn(real.getScraperSchedules) };
});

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

  // 2026-08-15: was "all 14 active sources". luma / heritage-museum /
  // heritage-fest were being scraped in production but missing from the
  // schedule list, so this page under-reported the inventory by three.
  it("lists all 15 active sources", () => {
    render(<AdminScrapersPage />);
    const text = document.body.textContent ?? "";
    for (const source of [
      "eventbrite",
      "sistic",
      "onepa",
      "luma",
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

  // The fast (02:00) / slow (04:00) split merged into one group, now at 03:00,
  // so every row carries the same cadence — assert the old labels are GONE
  // rather than only that 03:00 is present, so a partial revert fails here.
  it("shows a single 03:00 cadence label on every active row", () => {
    render(<AdminScrapersPage />);
    const inputs = Array.from(
      document.querySelectorAll<HTMLInputElement>("input[data-testid='frequency-input']"),
    );
    const values = inputs.map((i) => i.value).join(" | ");
    expect(values).toMatch(/daily at 03:00/i);
    expect(values).not.toMatch(/daily at 02:00/i);
    expect(values).not.toMatch(/daily at 04:00/i);
  });

  it("shows a disabled source with its reason", () => {
    vi.mocked(getScraperSchedules).mockReturnValueOnce([
      {
        source: "blocked-site",
        label: "Blocked Site",
        group: "disabled",
        cron: "",
        timezone: "Asia/Singapore",
        frequency: "Disabled",
        enabled: false,
        disabledReason: "refuses requests from datacenter IPs",
      },
    ]);
    render(<AdminScrapersPage />);
    const section = screen.getByRole("heading", { name: "Disabled" }).closest("section");
    expect(section).toHaveTextContent("blocked-site");
    expect(section).toHaveTextContent("refuses requests from datacenter IPs");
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
