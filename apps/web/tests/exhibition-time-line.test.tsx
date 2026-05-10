import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

let currentLocale: "en" | "zh" = "en";

vi.mock("next-intl", () => ({
  useLocale: () => currentLocale,
  useTranslations: () => (key: string, params?: Record<string, unknown>) => {
    if (currentLocale === "zh") {
      if (key === "openingSoon") return `${params?.date ?? ""} 开放`;
      if (key === "lastChanceDays") return `最后 ${params?.days} 天 · ${params?.weekday} 结束`;
      if (key === "endsToday") return "今天结束";
      if (key === "endsTomorrow") return "明天结束";
      if (key === "newOpened") return `新 · ${params?.since ?? ""}`;
      if (key === "openedToday") return "今天开放";
      if (key === "openedYesterday") return "昨天开放";
      if (key === "openedDaysAgo") return `${params?.days ?? 0} 天前开放`;
      if (key === "daily") return "每天";
      if (key === "until") return `截止 ${params?.date ?? ""} · 剩余 ${params?.days ?? 0} 天`;
    } else {
      if (key === "openingSoon") return `Opens ${params?.date ?? ""}`;
      if (key === "lastChanceDays")
        return `Last ${params?.days} ${Number(params?.days) === 1 ? "day" : "days"} · ends ${params?.weekday}`;
      if (key === "endsToday") return "Ends today";
      if (key === "endsTomorrow") return "Ends tomorrow";
      if (key === "newOpened") return `New · ${params?.since ?? ""}`;
      if (key === "openedToday") return "opened today";
      if (key === "openedYesterday") return "opened yesterday";
      if (key === "openedDaysAgo") return `opened ${params?.days ?? 0}d ago`;
      if (key === "daily") return "Daily";
      if (key === "until") return `Until ${params?.date ?? ""} · ${params?.days ?? 0}d left`;
    }
    return key;
  },
}));

import { ExhibitionTimeLine } from "@/components/exhibition-time-line";

describe("<ExhibitionTimeLine> urgent variants", () => {
  it("zh: 0 days left renders '今天结束' (no weekday, no '0 天')", () => {
    currentLocale = "zh";
    const ends = new Date("2026-05-10T11:00:00Z"); // Sun in SGT
    render(<ExhibitionTimeLine display={{ kind: "urgent", daysLeft: 0, ends }} />);
    expect(screen.getByText("今天结束")).toBeInTheDocument();
    expect(screen.queryByText(/0 天/)).toBeNull();
    expect(screen.queryByText(/Sun/)).toBeNull();
  });

  it("en: 0 days left renders 'Ends today' (no weekday, no '0 days')", () => {
    currentLocale = "en";
    const ends = new Date("2026-05-10T11:00:00Z"); // Sun in SGT
    render(<ExhibitionTimeLine display={{ kind: "urgent", daysLeft: 0, ends }} />);
    expect(screen.getByText("Ends today")).toBeInTheDocument();
    expect(screen.queryByText(/0 day/)).toBeNull();
    expect(screen.queryByText(/Sun/)).toBeNull();
  });

  it("zh: 1 day left renders '明天结束'", () => {
    currentLocale = "zh";
    const ends = new Date("2026-05-11T11:00:00Z"); // Mon in SGT
    render(<ExhibitionTimeLine display={{ kind: "urgent", daysLeft: 1, ends }} />);
    expect(screen.getByText("明天结束")).toBeInTheDocument();
  });

  it("en: 1 day left renders 'Ends tomorrow'", () => {
    currentLocale = "en";
    const ends = new Date("2026-05-11T11:00:00Z");
    render(<ExhibitionTimeLine display={{ kind: "urgent", daysLeft: 1, ends }} />);
    expect(screen.getByText("Ends tomorrow")).toBeInTheDocument();
  });

  it("zh: ≥2 days left localizes weekday (e.g. '周日' not 'Sun')", () => {
    currentLocale = "zh";
    const ends = new Date("2026-05-17T11:00:00Z"); // Sun in SGT (2026-05-17 19:00 SGT)
    render(<ExhibitionTimeLine display={{ kind: "urgent", daysLeft: 7, ends }} />);
    expect(screen.getByText(/最后 7 天 · 周日 结束/)).toBeInTheDocument();
    expect(screen.queryByText(/Sun/)).toBeNull();
  });

  it("en: ≥2 days left keeps short English weekday", () => {
    currentLocale = "en";
    const ends = new Date("2026-05-17T11:00:00Z"); // Sun in SGT
    render(<ExhibitionTimeLine display={{ kind: "urgent", daysLeft: 7, ends }} />);
    expect(screen.getByText(/Last 7 days · ends Sun/)).toBeInTheDocument();
  });
});
