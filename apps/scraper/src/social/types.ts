export type Platform = "rednote" | "instagram";

export type ThemeKey = "week-preview" | "family" | "weekend-free" | "weekend-guide" | "next-week";

export type ValueBias = "free" | "value" | "balanced";

export interface ThemeConfig {
  dateFilter: string;
  categoryFilter: string;
  rednoteTitleHint: string;
  instagramTitleHint: string;
  valueBias?: ValueBias;
}

export const THEMES: Record<ThemeKey, ThemeConfig> = {
  "week-preview": {
    dateFilter: "week",
    categoryFilter: "all",
    rednoteTitleHint: "本周活动预览",
    instagramTitleHint: "This Week in SG",
    valueBias: "balanced",
  },
  family: {
    dateFilter: "week",
    categoryFilter: "family",
    rednoteTitleHint: "亲子活动推荐",
    instagramTitleHint: "Family Events This Week",
    valueBias: "balanced",
  },
  "weekend-free": {
    dateFilter: "weekend",
    // categoryFilter "all" (not "free") — free is a SOFT preference only, not a
    // hard SQL exclusion. valueBias "free" still scores `is_free` at +2 so the
    // carousel leans free-first, but paid marquee picks with strong photos /
    // signature venues can still surface. See docs/marketing/strategy/overview.md
    // "Free is a soft signal, never a hard filter".
    categoryFilter: "all",
    rednoteTitleHint: "周末活动指南",
    instagramTitleHint: "Weekend Picks",
    valueBias: "free",
  },
  "weekend-guide": {
    dateFilter: "weekend",
    categoryFilter: "all",
    rednoteTitleHint: "周末活动攻略",
    instagramTitleHint: "Weekend Top Picks",
    valueBias: "value",
  },
  "next-week": {
    dateFilter: "next-week",
    categoryFilter: "all",
    rednoteTitleHint: "下周值得期待",
    instagramTitleHint: "Next Week Preview",
    valueBias: "balanced",
  },
};

export const BATCH_THEMES: ThemeKey[] = [
  "week-preview",
  "family",
  "weekend-free",
  "weekend-guide",
  "next-week",
];

export interface SelectedEvent {
  title: string;
  venue: string;
  time: string;
  price: string;
  category: string[];
  source_url: string;
  image_url: string | null;
  is_free: boolean;
}

export interface GeneratedText {
  title: string;
  text: string;
  tags: string[];
  hook_style: string;
  highlight_event: string;
}

export interface PostOutput {
  platform: Platform;
  theme: ThemeKey;
  generated_at: string;
  date_range: string;
  title: string;
  text: string;
  tags: string[];
  hook_style: string;
  highlight_event: string;
  images: string[];
  events: Array<{
    title: string;
    venue: string;
    time: string;
    price: string;
    category: string[];
    source_url: string;
    image_file: string;
    has_original_image: boolean;
  }>;
}

export interface ImageDimensions {
  width: number;
  height: number;
}

export const PLATFORM_DIMENSIONS: Record<Platform, ImageDimensions> = {
  rednote: { width: 1080, height: 1440 },
  instagram: { width: 1080, height: 1350 },
};

export const BRAND_ORANGE = "#FF6B35";
export const BRAND_ORANGE_LIGHT = "#FF8F5C";
