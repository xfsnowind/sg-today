/**
 * The FAQ and llms.txt tell visitors, and the assistants that quote us, when the
 * data is refreshed. The hour they name is the hour the scraper runs (#517).
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/i18n/navigation", () => ({ Link: "a" }));

import { SCHEDULE_GROUPS } from "@/lib/admin/scraper-schedule";
import { findFaqItem } from "@/app/[locale]/faq/faq-data";
import { FAQ_SECTIONS as FAQ_EN } from "@/app/[locale]/faq/faq-data.en";
import { findFaqItem as findZh } from "@/app/[locale]/faq/faq-data.zh";
import { GET } from "@/app/llms.txt/route";

const [minute, hour] = SCHEDULE_GROUPS.daily.cronSgt.split(" ");
const scrapeTime = `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;

const clockTimes = (text: string) => text.match(/\d{1,2}:\d{2}/g);

describe("the published refresh time", () => {
  it.each([
    ["English", (id: string) => findFaqItem(FAQ_EN, id)],
    ["Chinese", findZh],
  ])("is the scraper's hour in the %s FAQ, on the page and in its JSON-LD", (_, find) => {
    const item = find("how-often-updated")!;
    expect(clockTimes(renderToStaticMarkup(<>{item.answer}</>))).toEqual([scrapeTime]);
    expect(clockTimes(item.plainAnswer!)).toEqual([scrapeTime]);
  });

  it("is the scraper's hour in llms.txt", async () => {
    const body = await (await GET()).text();
    const cadence = /## Update cadence\n([\s\S]*?)\n## /.exec(body)![1];
    expect(clockTimes(cadence)).toEqual([scrapeTime]);
  });
});
