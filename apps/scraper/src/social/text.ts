import Anthropic from "@anthropic-ai/sdk";
import type { Platform, ThemeKey, SelectedEvent, GeneratedText } from "./types.js";
import { THEMES } from "./types.js";

const REDNOTE_TAG_POOL = [
  "#新加坡",
  "#新加坡生活",
  "#新加坡旅游",
  "#新加坡攻略",
  "#SGToday",
  "#新加坡活动",
  "#新加坡周末",
  "#新加坡展览",
  "#新加坡演唱会",
  "#免费活动",
  "#新加坡免费",
  "#薅羊毛新加坡",
  "#省钱攻略",
  "#新加坡亲子",
  "#新加坡遛娃",
  "#亲子活动",
  "#新加坡带娃",
  "#周末去哪玩",
  "#新加坡探店",
  "#新加坡打卡",
  "#小众景点",
  "#新加坡周末好去处",
  "#今天做什么",
  "#下雨天去哪",
];

const INSTAGRAM_TAG_POOL = [
  "#SGToday",
  "#SingaporeEvents",
  "#ThingsToDoSG",
  "#SGWeekend",
  "#SingaporeLife",
  "#Singapore",
  "#ExploreSingapore",
  "#SGFree",
  "#FreeEventsSG",
  "#FreeThingsToDo",
  "#BudgetSingapore",
  "#SGMusic",
  "#SingaporeConcerts",
  "#LiveMusicSG",
  "#SGArts",
  "#SingaporeExhibitions",
  "#ArtSG",
  "#MuseumsSG",
  "#SGFood",
  "#SingaporeFood",
  "#FoodEventsSG",
  "#SGFamily",
  "#SingaporeKids",
  "#FamilyFunSG",
  "#ThingsToDoInSingapore",
  "#SingaporeTravel",
  "#VisitSingapore",
  "#WhatToDoSG",
  "#SGWeekendPlans",
  "#SingaporeLocal",
];

export function buildPrompt(
  platform: Platform,
  theme: ThemeKey,
  dateRange: string,
  events: SelectedEvent[],
): string {
  const themeConfig = THEMES[theme];
  const titleHint =
    platform === "rednote" ? themeConfig.rednoteTitleHint : themeConfig.instagramTitleHint;
  const tagPool = platform === "rednote" ? REDNOTE_TAG_POOL : INSTAGRAM_TAG_POOL;

  const platformRules =
    platform === "rednote"
      ? `- Language: Chinese (Simplified)
- Body text: 300-800 characters
- Tags: select 15-20 from the tag pool provided
- Format: emoji-rich, use numbered list for events (1️⃣ 2️⃣ etc.)
- End with a CTA encouraging saves (收藏)`
      : `- Language: English
- Caption: 200-500 characters (concise)
- Hashtags: select 20-25 from the tag pool provided (will go in first comment)
- Format: numbered list with emoji prefixes per event
- End with CTA + "link in bio"`;

  const eventsJson = JSON.stringify(
    events.map((e) => ({
      title: e.title,
      venue: e.venue,
      time: e.time,
      price: e.price,
      category: e.category,
    })),
    null,
    2,
  );

  return `You are a social media content creator for SG Today (sgtoday.sg), a Singapore event discovery platform.

PLATFORM: ${platform}
THEME: ${titleHint}
DATE RANGE: ${dateRange}

EVENTS:
${eventsJson}

PLATFORM RULES:
${platformRules}

TAG POOL (select a fresh subset each time — do NOT use all of them):
${tagPool.join(", ")}

STYLE GUIDELINES:
- Write as a friendly local who genuinely loves discovering events
- Each post should feel fresh — vary your hook style randomly:
  * Question hooks ("你知道这周有几个免费活动吗？" / "Did you know there are X free events this weekend?")
  * Exclamation hooks ("这个周末也太丰富了吧！" / "This weekend is packed!")
  * Data hooks ("8个活动，5个免费" / "8 events, 5 free, all near MRT")
  * Suspense hooks ("有一个活动99%的人都不知道..." / "Most people don't know about this...")
- Vary CTA style each time — don't always use the same ending
- Identify what makes THIS set of events special and build the narrative around it
- Include a personal tip or recommendation that feels authentic
- Do NOT copy any example text from above — create something original

OUTPUT FORMAT (respond with ONLY valid JSON, no markdown):
{
  "title": "short punchy cover image title (max 20 chars for rednote, max 40 chars for instagram)",
  "text": "full post body text",
  "tags": ["#tag1", "#tag2", ...],
  "hook_style": "which style you chose",
  "highlight_event": "title of the star event"
}`;
}

export function parseTextResponse(raw: string): GeneratedText | null {
  try {
    const cleaned = raw
      .replace(/```json\n?/g, "")
      .replace(/```\n?/g, "")
      .trim();
    const parsed = JSON.parse(cleaned);
    if (!parsed.title || !parsed.text || !Array.isArray(parsed.tags)) return null;
    return parsed as GeneratedText;
  } catch {
    return null;
  }
}

export function generateFallbackText(
  platform: Platform,
  theme: ThemeKey,
  dateRange: string,
  events: SelectedEvent[],
): GeneratedText {
  const themeConfig = THEMES[theme];

  if (platform === "rednote") {
    const title = `${themeConfig.rednoteTitleHint}`;
    const eventList = events
      .map(
        (e, i) =>
          `${["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣"][i] ?? "📌"} ${e.title}\n📍 ${e.venue}\n🕐 ${e.time}\n💰 ${e.price}`,
      )
      .join("\n\n");
    const text = `新加坡${dateRange}活动推荐！\n\n${eventList}\n\n📌 收藏这篇笔记！\n更多活动 👉 sgtoday.sg`;
    return {
      title,
      text,
      tags: REDNOTE_TAG_POOL.slice(0, 15),
      hook_style: "fallback",
      highlight_event: events[0]?.title ?? "",
    };
  }

  const title = themeConfig.instagramTitleHint;
  const eventList = events.map((e, i) => `${i + 1}. ${e.title} — ${e.venue}, ${e.time}`).join("\n");
  const text = `${events.length} events in Singapore (${dateRange})\n\n${eventList}\n\nAll events verified. Find more at sgtoday.sg (link in bio)`;
  return {
    title,
    text,
    tags: INSTAGRAM_TAG_POOL.slice(0, 20),
    hook_style: "fallback",
    highlight_event: events[0]?.title ?? "",
  };
}

export async function generateText(
  platform: Platform,
  theme: ThemeKey,
  dateRange: string,
  events: SelectedEvent[],
): Promise<GeneratedText> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.warn("ANTHROPIC_API_KEY not set, using fallback text generation");
    return generateFallbackText(platform, theme, dateRange, events);
  }

  const client = new Anthropic({ apiKey });
  const prompt = buildPrompt(platform, theme, dateRange, events);

  try {
    const response = await client.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 2000,
      temperature: 1.0,
      messages: [{ role: "user", content: prompt }],
    });

    const text = response.content[0].type === "text" ? response.content[0].text : "";
    const parsed = parseTextResponse(text);
    if (parsed) return parsed;

    console.warn("Failed to parse Claude response, using fallback");
    return generateFallbackText(platform, theme, dateRange, events);
  } catch (err) {
    console.warn("Claude API call failed, using fallback:", err);
    return generateFallbackText(platform, theme, dateRange, events);
  }
}
