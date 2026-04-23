import type { Event } from "@sg-today/types";

export type Platform = "rednote" | "instagram";

export type ThemeKey = "week-preview" | "family" | "weekend-free" | "weekend-guide" | "next-week";

export interface ThemeConfig {
  dateFilter: string;
  categoryFilter: string;
  rednoteTitleHint: string;
  instagramTitleHint: string;
}

export const THEMES: Record<ThemeKey, ThemeConfig> = {
  "week-preview": {
    dateFilter: "week",
    categoryFilter: "all",
    rednoteTitleHint: "本周活动预览",
    instagramTitleHint: "This Week in SG",
  },
  family: {
    dateFilter: "week",
    categoryFilter: "family",
    rednoteTitleHint: "亲子活动推荐",
    instagramTitleHint: "Family Events This Week",
  },
  "weekend-free": {
    dateFilter: "weekend",
    categoryFilter: "free",
    rednoteTitleHint: "周末免费活动",
    instagramTitleHint: "Free This Weekend",
  },
  "weekend-guide": {
    dateFilter: "weekend",
    categoryFilter: "all",
    rednoteTitleHint: "周末活动攻略",
    instagramTitleHint: "Weekend Top Picks",
  },
  "next-week": {
    dateFilter: "next-week",
    categoryFilter: "all",
    rednoteTitleHint: "下周值得期待",
    instagramTitleHint: "Next Week Preview",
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
